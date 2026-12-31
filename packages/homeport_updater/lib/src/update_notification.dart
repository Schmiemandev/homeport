/// The notification that says an update is waiting, in the app's own words.
class UpdateNotification {
  const UpdateNotification({
    this.title = 'Update ready',
    this.text = 'Open the app to install it.',
    this.channel = 'Updates',
  });

  final String title;
  final String text;

  /// The name of this kind of notification in Android's settings.
  final String channel;
}
