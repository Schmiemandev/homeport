import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homeport_updater/homeport_updater.dart';

const channel = MethodChannel('homeport_updater');

void main() {
  final messenger =
      TestWidgetsFlutterBinding.ensureInitialized().defaultBinaryMessenger;
  final apk = List.generate(200000, (i) => i % 251);

  late HttpServer server;
  late Directory cache;
  late FutureOr<void> Function(HttpRequest request) answer;
  late Future<Object?> Function(Map<Object?, Object?> arguments) onInstall;
  late List<Uri> asked;
  final errors = <Object>[];

  Map<String, Object> release({int build = 5, int? size, String? name}) => {
    'packageName': name ?? 'com.example.app',
    'versionCode': build,
    'versionName': '1.5.0',
    'notes': 'Çay',
    'sha256': 'abc',
    'size': size ?? apk.length,
    'publishedAt': '2026-12-28T10:00:00.000Z',
    'path': '/d/secret/$build.apk',
  };

  void sendJson(HttpRequest request, Object json) => request.response
    ..headers.contentType = ContentType.json
    ..write(jsonEncode(json))
    ..close();

  HomeportUpdater updater() => HomeportUpdater(
    server: Uri.parse('http://127.0.0.1:${server.port}'),
    key: 'secret',
    allowInsecureServer: true,
    onError: errors.add,
  );

  Future<void> fromAndroid(String status) => messenger.handlePlatformMessage(
    channel.name,
    channel.codec.encodeMethodCall(
      MethodCall('installStatus', {'status': status, 'message': 'why'}),
    ),
    null,
  );

  setUp(() async {
    // The test binding blocks the network; these tests use a real local server.
    HttpOverrides.global = null;
    errors.clear();
    asked = [];
    cache = Directory.systemTemp.createTempSync('homeport');
    server = await HttpServer.bind('127.0.0.1', 0);
    answer = (request) => request.uri.path.startsWith('/d/')
        ? (request.response
            ..add(apk)
            ..close())
        : sendJson(request, release());
    server.listen((request) {
      asked.add(request.uri);
      answer(request);
    });
    onInstall = (_) async => null;
    messenger.setMockMethodCallHandler(channel, (call) async {
      return switch (call.method) {
        'appInfo' => {
          'packageName': 'com.example.app',
          'versionCode': 4,
          'sdk': 36,
          'deviceId': 'some-id',
          'cacheDir': cache.path,
        },
        'startBackground' => onInstall(call.arguments as Map<Object?, Object?>),
        'install' => onInstall(call.arguments as Map<Object?, Object?>),
        _ => null,
      };
    });
  });

  tearDown(() async {
    await server.close(force: true);
    cache.deleteSync(recursive: true);
  });

  test('offers a newer version, and tells the server what this is', () async {
    final update = await updater().check();
    expect(update!.versionName, '1.5.0');
    expect(update.notes, 'Çay');
    expect(asked.single.path, '/api/v1/apps/secret/latest');
    expect(asked.single.queryParameters, {
      'versionCode': '4',
      'sdk': '36',
      'device': 'some-id',
    });
  });

  test('says nothing when there is nothing newer', () async {
    answer = (request) => request.response
      ..statusCode = 204
      ..close();
    expect(await updater().check(), isNull);
    answer = (request) => sendJson(request, release(build: 4));
    expect(await updater().check(), isNull);
    expect(errors, isEmpty);
  });

  test('never throws when the server is wrong or away', () async {
    final trouble = <void Function(HttpRequest)>[
      (r) => r.response
        ..statusCode = 500
        ..close(),
      (r) => r.response
        ..write('<html>')
        ..close(),
      (r) => sendJson(r, {'packageName': 'com.example.app'}),
      (r) => sendJson(r, release(name: 'com.example.other')),
    ];
    for (final kind in trouble) {
      answer = kind;
      expect(await updater().check(), isNull);
    }
    final gone = updater();
    await server.close(force: true);
    expect(await gone.check(), isNull);
    expect(errors, hasLength(5));
  });

  test('only accepts https', () {
    expect(
      () => HomeportUpdater(server: Uri.parse('http://x.com'), key: 'k'),
      throwsArgumentError,
    );
    expect(HomeportUpdater.fromEnvironment(), isNull);
  });

  test('downloads the APK, gives it to Android and passes on a no', () async {
    onInstall = (arguments) async {
      expect(arguments['sha256'], 'abc');
      expect(File(arguments['path']! as String).readAsBytesSync(), apk);
      Future(
        () => fromAndroid('confirm').then((_) => fromAndroid('cancelled')),
      );
      return null;
    };
    final subject = updater();
    final steps = await subject.install((await subject.check())!).toList();
    expect((steps.whereType<Downloading>().last).progress, 1);
    expect(steps[steps.length - 3], isA<Installing>());
    expect(steps[steps.length - 2], isA<WaitingForConfirmation>());
    expect((steps.last as UpdateFailed).reason, UpdateFailure.cancelled);

    // Trying again doesn't download it again.
    asked.clear();
    final again = await subject.install((await subject.check())!).toList();
    expect(again.first, isA<Installing>());
    expect(asked, hasLength(1));
  });

  test('a download that is too short or too long fails', () async {
    for (final size in [apk.length + 1, apk.length - 1]) {
      answer = (request) => request.uri.path.startsWith('/d/')
          ? (request.response
              ..add(apk)
              ..close())
          : sendJson(request, release(size: size));
      final subject = updater();
      final steps = await subject.install((await subject.check())!).toList();
      expect((steps.last as UpdateFailed).reason, UpdateFailure.download);
    }
  });

  test('stops when nobody listens, and goes on from there later', () async {
    final ranges = <String?>[];
    final held = Completer<void>();
    answer = (request) async {
      if (!request.uri.path.startsWith('/d/')) {
        return sendJson(request, release());
      }
      final range = request.headers.value('range');
      ranges.add(range);
      if (range == null) {
        // Half of it, and then a very slow connection.
        request.response
          ..contentLength = apk.length
          ..add(apk.sublist(0, 100000));
        await request.response.flush();
        await held.future;
        return;
      }
      final from = int.parse(range.substring(6, range.length - 1));
      request.response
        ..statusCode = 206
        ..add(apk.sublist(from));
      await request.response.close();
    };
    onInstall = (arguments) async {
      expect(File(arguments['path']! as String).readAsBytesSync(), apk);
      throw PlatformException(code: 'enough');
    };
    final subject = updater();
    final update = (await subject.check())!;
    final half = Completer<void>();
    final listening = subject.install(update).listen((step) {
      if (step is Downloading && step.progress >= 0.5 && !half.isCompleted) {
        half.complete();
      }
    });
    await half.future;
    unawaited(listening.cancel());
    await server.close(force: true);
    held.complete();
    await Future<void>.delayed(const Duration(milliseconds: 100));

    server = await HttpServer.bind('127.0.0.1', 0);
    server.listen(answer);
    final steps = await updater().install(update).toList();
    expect((steps.first as Downloading).progress, 0.5);
    expect(steps.whereType<Installing>(), hasLength(1));
    expect(ranges, [null, 'bytes=100000-']);
  });

  test('a damaged file is thrown away', () async {
    onInstall = (_) async => throw PlatformException(code: 'wrong_file');
    final subject = updater();
    final steps = await subject.install((await subject.check())!).toList();
    expect((steps.last as UpdateFailed).reason, UpdateFailure.damagedFile);
    expect(Directory('${cache.path}/homeport').listSync(), isEmpty);
  });

  test('tells apart why Google stopped an update', () async {
    for (final (status, reason) in [
      ('unregistered', UpdateFailure.notRegistered),
      ('unverified', UpdateFailure.notVerified),
    ]) {
      onInstall = (_) async {
        scheduleMicrotask(() => fromAndroid(status));
        return null;
      };
      final update = await updater().check();
      final last = await updater().install(update!).last;
      expect((last as UpdateFailed).reason, reason);
    }
  });

  test('passes the settings for the background on to Android', () async {
    Map<Object?, Object?>? given;
    onInstall = (arguments) async => given = arguments;
    await updater().updateInBackground(installByItself: true);
    expect(given, {
      'server': 'http://127.0.0.1:${server.port}',
      'key': 'secret',
      'installByItself': true,
      'everyMinutes': 360,
      'onlyOnWifi': true,
      'title': 'Update ready',
      'text': 'Open the app to install it.',
      'channel': 'Updates',
    });
    expect(
      () => updater().updateInBackground(
        installByItself: true,
        every: const Duration(minutes: 5),
      ),
      throwsArgumentError,
    );
  });
}
