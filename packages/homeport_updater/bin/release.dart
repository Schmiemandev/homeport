// Tests, builds and uploads a release of the Flutter app in this folder.
import 'dart:convert';
import 'dart:io';

const _usage = '''
Tests, builds and uploads a release of the app in this folder.

  dart run homeport_updater:release --notes "What is new"

  --notes TEXT        what is new, shown in the app and on the install page
  --notes-file FILE   the same, from a text file
  --publish           offer it to phones right away, if the token may do that
  --skip-tests        don't run flutter test first
  --apk FILE          upload this APK instead of building one
  --save-token        only store the upload token of this app on this computer

Settings are in homeport.json, next to pubspec.yaml:

  {
    "HOMEPORT_SERVER": "https://updates.example.com",
    "HOMEPORT_KEY": "the key from the app's page on homeport"
  }

The upload token comes from HOMEPORT_TOKEN, or from --save-token.
''';

/// A problem with a message that says enough by itself.
class _Stop implements Exception {
  const _Stop(this.message);

  final String message;
}

Future<void> main(List<String> arguments) async {
  try {
    await _release(_Options.parse(arguments));
  } on _Stop catch (stop) {
    stderr.writeln(stop.message);
    exitCode = 1;
  } on SocketException catch (error) {
    stderr.writeln('homeport can\'t be reached: ${error.message}');
    exitCode = 1;
  }
}

class _Options {
  String notes = '';
  bool publish = false;
  bool skipTests = false;
  bool saveToken = false;
  String? apk;

  static _Options parse(List<String> arguments) {
    final options = _Options();
    final rest = arguments.iterator;
    String value(String name) {
      if (!rest.moveNext()) throw _Stop('$name needs a value.');
      return rest.current;
    }

    while (rest.moveNext()) {
      switch (rest.current) {
        case '--notes':
          options.notes = value('--notes');
        case '--notes-file':
          final file = File(value('--notes-file'));
          if (!file.existsSync()) throw _Stop('There is no ${file.path}.');
          options.notes = file.readAsStringSync();
        case '--publish':
          options.publish = true;
        case '--skip-tests':
          options.skipTests = true;
        case '--save-token':
          options.saveToken = true;
        case '--apk':
          options.apk = value('--apk');
        case '--help' || '-h':
          stdout.write(_usage);
          exit(0);
        case final other:
          throw _Stop('Unknown option $other.\n\n$_usage');
      }
    }
    return options;
  }
}

Future<void> _release(_Options options) async {
  final (:server, :key) = _readSettings();
  if (options.saveToken) return _saveToken(key);
  final token = _token(key);

  final File apk;
  if (options.apk case final path?) {
    apk = File(path);
  } else {
    if (!options.skipTests && Directory('test').existsSync()) {
      await _run('flutter', ['test']);
    }
    apk = File('build/app/outputs/flutter-apk/app-release.apk');
    // So an old file can never be uploaded by mistake.
    if (apk.existsSync()) apk.deleteSync();
    await _run('flutter', [
      'build',
      'apk',
      '--release',
      '--dart-define-from-file=homeport.json',
    ]);
  }
  if (!apk.existsSync()) throw _Stop('There is no ${apk.path}.');
  await _upload(server, token, apk, options);
}

({Uri server, String key}) _readSettings() {
  final file = File('homeport.json');
  if (!file.existsSync()) {
    throw const _Stop('There is no homeport.json here.\n\n$_usage');
  }
  final Object? json;
  try {
    json = jsonDecode(file.readAsStringSync());
  } on FormatException catch (error) {
    throw _Stop('homeport.json is not valid JSON: ${error.message}');
  }
  if (json case {
    'HOMEPORT_SERVER': final String server,
    'HOMEPORT_KEY': final String key,
  } when key.isNotEmpty) {
    final uri = Uri.tryParse(server);
    // Plain http would show the token to anyone on the way.
    final own = uri != null && ['localhost', '127.0.0.1'].contains(uri.host);
    if (uri == null || !(uri.isScheme('https') || own)) {
      throw const _Stop('HOMEPORT_SERVER must start with https://.');
    }
    return (server: uri, key: key);
  }
  throw const _Stop('homeport.json needs HOMEPORT_SERVER and HOMEPORT_KEY.');
}

File get _tokenFile {
  final home =
      Platform.environment['XDG_CONFIG_HOME'] ??
      '${Platform.environment['HOME'] ?? Platform.environment['USERPROFILE']}/.config';
  return File('$home/homeport/tokens.json');
}

Map<String, dynamic> _savedTokens() => _tokenFile.existsSync()
    ? jsonDecode(_tokenFile.readAsStringSync()) as Map<String, dynamic>
    : {};

String _token(String key) {
  final token = Platform.environment['HOMEPORT_TOKEN'] ?? _savedTokens()[key];
  if (token is String && token.isNotEmpty) return token;
  throw const _Stop(
    'No upload token for this app. Make one on its page on homeport, then run:\n'
    '  dart run homeport_updater:release --save-token',
  );
}

void _saveToken(String key) {
  stdout.write('Upload token (hp_...): ');
  final token = stdin.readLineSync()?.trim() ?? '';
  if (!token.startsWith('hp_')) throw const _Stop('A token starts with hp_.');
  final tokens = _savedTokens()..[key] = token;
  final file = _tokenFile;
  file.parent.createSync(recursive: true);
  if (!file.existsSync()) file.createSync();
  // Only readable by you, before the token is in it.
  if (!Platform.isWindows) Process.runSync('chmod', ['600', file.path]);
  file.writeAsStringSync(jsonEncode(tokens));
  stdout.writeln('Saved in ${file.path}');
}

Future<void> _run(String command, List<String> arguments) async {
  stdout.writeln('> $command ${arguments.join(' ')}');
  final process = await Process.start(
    command,
    arguments,
    mode: ProcessStartMode.inheritStdio,
    runInShell: Platform.isWindows,
  );
  if (await process.exitCode != 0) {
    throw _Stop('$command ${arguments.first} failed, nothing was uploaded.');
  }
}

Future<void> _upload(
  Uri server,
  String token,
  File apk,
  _Options options,
) async {
  final size = apk.lengthSync();
  stdout.writeln('Uploading ${(size / 1e6).toStringAsFixed(1)} MB');
  final client = HttpClient();
  try {
    final request = await client.postUrl(server.resolve('/api/v1/releases'));
    request.followRedirects = false;
    request.contentLength = size;
    request.headers
      ..set('Authorization', 'Bearer $token')
      ..set('Content-Type', 'application/vnd.android.package-archive')
      ..set('X-Homeport-Notes', base64Encode(utf8.encode(options.notes)))
      ..set('X-Homeport-Publish', '${options.publish}');
    await request.addStream(apk.openRead());
    final response = await request.close();
    final text = await utf8.decodeStream(response);
    final Object? answer;
    try {
      answer = jsonDecode(text);
    } on FormatException {
      throw _Stop('homeport answered ${response.statusCode}: $text');
    }
    if (answer case {'error': final String error}) throw _Stop(error);
    if (answer case {
      'versionName': final String name,
      'versionCode': final int code,
      'status': final String status,
      'warnings': final List<dynamic> warnings,
    }) {
      for (final warning in warnings) {
        stdout.writeln('Note: $warning');
      }
      stdout.writeln(
        // Not what was asked for: homeport can decide to keep it a draft.
        status == 'published'
            ? 'Version $name (build $code) is published.'
            : 'Version $name (build $code) is a draft. Publish it on $server',
      );
      return;
    }
    throw _Stop('homeport gave an answer this command doesn\'t know: $text');
  } finally {
    client.close(force: true);
  }
}
