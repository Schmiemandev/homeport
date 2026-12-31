/// A newer version of this app that the server offers.
class HomeportUpdate {
  const HomeportUpdate({
    required this.versionCode,
    required this.versionName,
    required this.notes,
    required this.size,
    required this.sha256,
    required this.publishedAt,
    required this.path,
  });

  /// Throws a [FormatException] or [TypeError] when [json] isn't what
  /// homeport sends.
  factory HomeportUpdate.fromJson(Map<String, dynamic> json) => HomeportUpdate(
    versionCode: json['versionCode'] as int,
    versionName: json['versionName'] as String,
    notes: json['notes'] as String,
    size: json['size'] as int,
    sha256: json['sha256'] as String,
    publishedAt: DateTime.parse(json['publishedAt'] as String),
    path: json['path'] as String,
  );

  /// The build number (after the + in pubspec.yaml).
  final int versionCode;

  /// The version people see, such as 1.2.0.
  final String versionName;

  /// What is new, as written with the release. Can be empty.
  final String notes;

  /// The size of the download in bytes.
  final int size;

  /// The fingerprint of the APK, checked before it is installed.
  final String sha256;

  final DateTime publishedAt;

  /// Where the APK is on the server.
  final String path;
}
