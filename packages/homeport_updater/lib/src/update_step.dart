/// What [HomeportUpdater.install] is doing.
sealed class UpdateStep {
  const UpdateStep();
}

/// The APK is coming in; [progress] goes from 0 to 1.
class Downloading extends UpdateStep {
  const Downloading(this.progress);

  final double progress;
}

/// Android has the APK. When all goes well it closes the app after this, so
/// this is often the last step the app sees.
class Installing extends UpdateStep {
  const Installing();
}

/// Android asks the user to confirm the update, in its own window.
class WaitingForConfirmation extends UpdateStep {
  const WaitingForConfirmation();
}

/// The update is not installed; the app goes on in the version it was.
class UpdateFailed extends UpdateStep {
  const UpdateFailed(this.reason, [this.details]);

  final UpdateFailure reason;

  /// Technical details for a log, not for the user.
  final String? details;
}

enum UpdateFailure {
  /// The server couldn't be reached, or the download stopped halfway.
  download,

  /// The downloaded file isn't the one the server described.
  damagedFile,

  /// The user said no to Android's question.
  cancelled,

  /// The phone blocked it, for example because of Play Protect or a rule for
  /// apps from outside the Play Store.
  blocked,

  /// Google's developer verification stopped it: the app isn't registered with
  /// Google. Only the developer can solve that.
  notRegistered,

  /// Android couldn't check with Google if the app is registered. Trying again
  /// with a good connection can help.
  notVerified,

  /// Android refused the APK: signed with another key, an older build, or not
  /// made for this phone.
  refused,

  /// There isn't enough room on the phone.
  storage,

  /// Anything else; see [UpdateFailed.details].
  other,
}
