import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

import 'homeport_update.dart';
import 'update_notification.dart';
import 'update_step.dart';

/// Checks a homeport server for a newer version of this app and installs it.
///
/// ```dart
/// final updater = HomeportUpdater.fromEnvironment();
/// final update = await updater?.check();
/// if (update != null) {
///   // Show it, and when the user says yes:
///   updater!.install(update).listen((step) { ... });
/// }
/// ```
class HomeportUpdater {
  /// [server] is the address of the homeport, [key] the app's secret key.
  ///
  /// The server has to use https, unless [allowInsecureServer] is set to try
  /// things out with a server on your own computer.
  HomeportUpdater({
    required this.server,
    required this.key,
    bool allowInsecureServer = false,
    this.onError,
  }) {
    if (!server.isScheme('https') &&
        !(allowInsecureServer && server.isScheme('http'))) {
      throw ArgumentError.value(server, 'server', 'must start with https://');
    }
  }

  /// The updater with the settings from `homeport.json`, which the release
  /// command builds into the app. Null when they aren't there, as in a normal
  /// `flutter run`: such a build doesn't look for updates.
  static HomeportUpdater? fromEnvironment({
    void Function(Object error)? onError,
  }) {
    const server = String.fromEnvironment('HOMEPORT_SERVER');
    const key = String.fromEnvironment('HOMEPORT_KEY');
    if (server.isEmpty || key.isEmpty) return null;
    return HomeportUpdater(
      server: Uri.parse(server),
      key: key,
      allowInsecureServer: const bool.fromEnvironment('HOMEPORT_INSECURE'),
      onError: onError,
    );
  }

  final Uri server;
  final String key;

  /// Hears what went wrong in [check], for a log.
  final void Function(Object error)? onError;

  static const _android = MethodChannel('homeport_updater');
  static const _patience = Duration(seconds: 15);

  Stream<UpdateStep>? _running;

  /// The newest version, or null when this is the newest one.
  ///
  /// Also null when the server can't be reached: being offline is normal, so
  /// it never throws. [onError] hears about it.
  Future<HomeportUpdate?> check() async {
    if (!Platform.isAndroid && !_testing) return null;
    final client = HttpClient()..connectionTimeout = _patience;
    try {
      final app = await _appInfo();
      final address = server.replace(
        path: '${_base}api/v1/apps/$key/latest',
        queryParameters: {
          'versionCode': '${app.versionCode}',
          'sdk': '${app.sdk}',
          'device': app.deviceId,
        },
      );
      return await _ask(client, address, app).timeout(_patience);
    } on Object catch (error) {
      onError?.call(error);
      return null;
    } finally {
      client.close(force: true);
    }
  }

  Future<HomeportUpdate?> _ask(
    HttpClient client,
    Uri address,
    _AppInfo app,
  ) async {
    final request = await client.getUrl(address);
    request.followRedirects = false;
    final response = await request.close();
    if (response.statusCode == HttpStatus.noContent) return null;
    if (response.statusCode != HttpStatus.ok) {
      throw HttpException('homeport answered ${response.statusCode}');
    }
    final text = await utf8.decodeStream(response);
    final json = jsonDecode(text) as Map<String, dynamic>;
    if (json['packageName'] != app.packageName) {
      throw FormatException(
        'This key is for ${json['packageName']}, not for ${app.packageName}.',
      );
    }
    final update = HomeportUpdate.fromJson(json);
    return update.versionCode > app.versionCode ? update : null;
  }

  /// Whether the user has allowed this app to install apps. Android needs that
  /// once. Without it, [install] still works, but Android sends the user to
  /// its settings halfway: better to ask first, with [openInstallSettings].
  Future<bool> canInstall() async =>
      await _android.invokeMethod<bool>('canInstall') ?? false;

  /// Opens the Android settings page with the switch for [canInstall]. Look at
  /// [canInstall] again when the app is back in front.
  Future<void> openInstallSettings() =>
      _android.invokeMethod<void>('openInstallSettings');

  /// Looks for updates while the app is closed, about once [every] period
  /// (at least 15 minutes), and downloads them.
  ///
  /// With [installByItself] it also installs them when nobody uses the app.
  /// That needs Android 12, and the user's OK of [canInstall]. When Android
  /// wants to ask the user, and always without [installByItself], a
  /// [notification] says that there is an update.
  ///
  /// Call this each time the app opens: it only changes something when the
  /// settings are different. It goes on until [stopUpdatingInBackground], also
  /// after a restart of the phone. Android decides the exact moment, and some
  /// phones are strict: keep [check] for when the app opens.
  Future<void> updateInBackground({
    required bool installByItself,
    Duration every = const Duration(hours: 6),
    bool onlyOnWifi = true,
    UpdateNotification notification = const UpdateNotification(),
  }) async {
    if (every < const Duration(minutes: 15)) {
      throw ArgumentError.value(every, 'every', 'must be 15 minutes or more');
    }
    if (!Platform.isAndroid && !_testing) return;
    await _android.invokeMethod<void>('startBackground', {
      'server': '$server',
      'key': key,
      'installByItself': installByItself,
      'everyMinutes': every.inMinutes,
      'onlyOnWifi': onlyOnWifi,
      'title': notification.title,
      'text': notification.text,
      'channel': notification.channel,
    });
  }

  /// Ends what [updateInBackground] started.
  static Future<void> stopUpdatingInBackground() async {
    if (!Platform.isAndroid && !_testing) return;
    await _android.invokeMethod<void>('stopBackground');
  }

  /// Lets Android ask the user if the app may show notifications, which
  /// Android 13 and newer need for the one of [updateInBackground].
  Future<void> askForNotifications() =>
      _android.invokeMethod<void>('askForNotifications');

  /// Downloads [update], checks it and gives it to Android.
  ///
  /// When it works, Android closes the app and the stream just ends with it.
  /// The app doesn't open again by itself. A second call while one is running
  /// gives the same stream.
  ///
  /// Cancelling the subscription stops the download. What is there already is
  /// kept, so the next try goes on where this one stopped.
  Stream<UpdateStep> install(HomeportUpdate update) {
    // Without this onCancel the download would go on with nobody listening.
    return _running ??= _install(
      update,
    ).asBroadcastStream(onCancel: (source) => source.cancel());
  }

  Stream<UpdateStep> _install(HomeportUpdate update) async* {
    final steps = StreamController<UpdateStep>();
    try {
      final app = await _appInfo();
      final folder = Directory('${app.cacheDir}/homeport');
      final apk = File(
        '${folder.path}/${update.versionCode}-${update.sha256}.apk',
      );
      if (!await _isWhole(apk, update)) {
        try {
          // Not yield*, which would pass errors on instead of throwing them here.
          await for (final step in _download(update, folder, apk)) {
            yield step;
          }
        } on Object catch (error) {
          yield UpdateFailed(UpdateFailure.download, '$error');
          return;
        }
      }

      yield const Installing();
      _android.setMethodCallHandler((call) async {
        if (call.method != 'installStatus' || steps.isClosed) return;
        final result = call.arguments as Map<Object?, Object?>;
        final step = _stepFor(result['status'], result['message'] as String?);
        if (step != null) steps.add(step);
        if (step is! WaitingForConfirmation) unawaited(steps.close());
      });
      try {
        await _android.invokeMethod<void>('install', {
          'path': apk.path,
          'sha256': update.sha256,
        });
      } on PlatformException catch (error) {
        final damaged = error.code == 'wrong_file';
        // Not used again: the next try downloads it anew.
        if (damaged) await apk.delete();
        yield UpdateFailed(
          damaged ? UpdateFailure.damagedFile : UpdateFailure.other,
          error.message,
        );
        return;
      }
      yield* steps.stream;
    } finally {
      _android.setMethodCallHandler(null);
      unawaited(steps.close());
      _running = null;
    }
  }

  Future<bool> _isWhole(File apk, HomeportUpdate update) async =>
      await apk.exists() && await apk.length() == update.size;

  Stream<UpdateStep> _download(
    HomeportUpdate update,
    Directory folder,
    File apk,
  ) async* {
    await folder.create(recursive: true);
    final part = File('${apk.path}.part');
    // Downloads of other versions are of no use any more.
    await for (final file in folder.list()) {
      if (file.path != part.path) await file.delete(recursive: true);
    }
    var received = await part.exists() ? await part.length() : 0;
    if (received >= update.size) received = 0;
    yield Downloading(received / update.size);

    final client = HttpClient()..connectionTimeout = _patience;
    IOSink? sink;
    try {
      final request = await client.getUrl(
        server.replace(path: '$_base${update.path.substring(1)}'),
      );
      if (received > 0) {
        request.headers.set(HttpHeaders.rangeHeader, 'bytes=$received-');
      }
      final response = await request.close().timeout(_patience);
      switch (response.statusCode) {
        case HttpStatus.partialContent when received > 0:
          break;
        case HttpStatus.ok:
          received = 0;
        case final other:
          throw HttpException('homeport answered $other');
      }
      sink = part.openWrite(
        mode: received > 0 ? FileMode.append : FileMode.write,
      );
      var shown = received * 100 ~/ update.size;
      // The time limit is for silence, not for the whole download.
      await for (final bytes in response.timeout(const Duration(seconds: 30))) {
        received += bytes.length;
        if (received > update.size) {
          await sink.close();
          await part.delete();
          throw const HttpException('The download is too big.');
        }
        sink.add(bytes);
        final percent = received * 100 ~/ update.size;
        if (percent > shown) {
          shown = percent;
          // Writing keeps up with the network, so memory stays small.
          await sink.flush();
          yield Downloading(received / update.size);
        }
      }
      if (received != update.size) {
        throw const HttpException('The download stopped halfway.');
      }
      await sink.close();
      await part.rename(apk.path);
    } finally {
      client.close(force: true);
      await sink?.close();
    }
  }

  static UpdateStep? _stepFor(Object? status, String? message) =>
      switch (status) {
        'installed' => null,
        'confirm' => const WaitingForConfirmation(),
        'cancelled' => UpdateFailed(UpdateFailure.cancelled, message),
        'blocked' => UpdateFailed(UpdateFailure.blocked, message),
        'unregistered' => UpdateFailed(UpdateFailure.notRegistered, message),
        'unverified' => UpdateFailed(UpdateFailure.notVerified, message),
        'refused' => UpdateFailed(UpdateFailure.refused, message),
        'storage' => UpdateFailed(UpdateFailure.storage, message),
        _ => UpdateFailed(UpdateFailure.other, message),
      };

  /// The path of the server, with a slash at the end.
  String get _base =>
      server.path.endsWith('/') ? server.path : '${server.path}/';

  Future<_AppInfo> _appInfo() async {
    final info = await _android.invokeMapMethod<String, Object?>('appInfo');
    return _AppInfo(
      packageName: info!['packageName']! as String,
      versionCode: info['versionCode']! as int,
      sdk: info['sdk']! as int,
      deviceId: info['deviceId']! as String,
      cacheDir: info['cacheDir']! as String,
    );
  }

  static bool get _testing => Platform.environment.containsKey('FLUTTER_TEST');
}

class _AppInfo {
  const _AppInfo({
    required this.packageName,
    required this.versionCode,
    required this.sdk,
    required this.deviceId,
    required this.cacheDir,
  });

  final String packageName;
  final int versionCode;
  final int sdk;
  final String deviceId;
  final String cacheDir;
}
