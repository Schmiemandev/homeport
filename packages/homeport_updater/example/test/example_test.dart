import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:homeport_updater_example/main.dart';

void main() {
  testWidgets('a build without homeport.json offers no update', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: ExamplePage()));
    await tester.pump();
    expect(find.text('This is the newest version.'), findsOneWidget);
    expect(find.text('Update now'), findsNothing);
  });
}
