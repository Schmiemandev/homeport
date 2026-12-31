import 'package:flutter/material.dart';
import 'package:homeport_updater/homeport_updater.dart';

void main() => runApp(const MaterialApp(home: ExamplePage()));

/// Looks for an update when it opens and offers it. A real app would show
/// this in its own style.
class ExamplePage extends StatefulWidget {
  const ExamplePage({super.key});

  @override
  State<ExamplePage> createState() => _ExamplePageState();
}

class _ExamplePageState extends State<ExamplePage> {
  final _updater = HomeportUpdater.fromEnvironment(
    onError: (error) => debugPrint('homeport: $error'),
  );
  HomeportUpdate? _update;
  String _status = 'Looking for updates...';

  @override
  void initState() {
    super.initState();
    _check();
    _updater?.updateInBackground(
      installByItself: true,
      every: const Duration(minutes: 15),
    );
  }

  Future<void> _check() async {
    final update = await _updater?.check();
    if (!mounted) return;
    setState(() {
      _update = update;
      _status = update == null
          ? 'This is the newest version.'
          : 'Version ${update.versionName} is here.\n${update.notes}';
    });
  }

  /// For the notification of an update in the background.
  Future<void> _askForNotifications() async => _updater?.askForNotifications();

  Future<void> _install() async {
    if (!await _updater!.canInstall()) {
      setState(
        () => _status = 'Allow this app to install updates, then try again.',
      );
      return _updater.openInstallSettings();
    }
    await for (final step in _updater.install(_update!)) {
      if (!mounted) return;
      setState(() {
        _status = switch (step) {
          Downloading(:final progress) =>
            'Downloading: ${(progress * 100).round()}%',
          Installing() => 'Installing. Open the app again afterwards.',
          WaitingForConfirmation() => 'Android asks if this is OK.',
          UpdateFailed(:final reason, :final details) =>
            'That didn\'t work (${reason.name}). $details',
        };
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('homeport example')),
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          spacing: 16,
          children: [
            Text(_status, textAlign: TextAlign.center),
            if (_update != null)
              FilledButton(
                onPressed: _install,
                child: const Text('Update now'),
              ),
            TextButton(
              onPressed: _askForNotifications,
              child: const Text('Allow notifications'),
            ),
          ],
        ),
      ),
    );
  }
}
