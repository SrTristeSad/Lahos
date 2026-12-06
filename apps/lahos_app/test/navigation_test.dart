import 'dart:typed_data' as typed;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';
import 'package:lahos_app/main.dart';
import 'package:lahos_app/features/feed.dart';
import 'package:lahos_app/features/channels.dart';
import 'package:lahos_app/features/messenger.dart';
import 'package:lahos_app/features/profiles.dart';
import 'package:lahos_app/features/media.dart';
import 'package:lahos_app/features/notifications.dart';

const publicId='00000000-0000-4000-8000-000000000001';
const alternateId='00000000-0000-4000-8000-000000000002';
class NavigationGateway extends Gateway {
  bool approved=true;
  String selected=publicId;
  final calls=<Json>[];
  NavigationGateway():super(Uri.parse('https://example.invalid'),client:MockClient((_)async=>throw StateError('Unexpected network')));
  @override
  Future<dynamic> call(String method,String path,{String? token,String? profile,Json? body,Map<String,String>? query,typed.Uint8List? binary,String? mediaKind})async{
    calls.add({'method':method,'path':path,'profile':profile});
    switch(path){
      case '/v1/auth/login':
        return {'accessToken':List.filled(64,'a').join(),'expiresIn':3600};
      case '/v1/age-verification':
        return {'ageVerified':approved,'state':approved?'approved':'pending'};
      case '/v1/profiles':
        return [
          {'id':publicId,'display_name':'Public fixture','slot':0,'interaction_default':selected==publicId},
          {'id':alternateId,'display_name':'Alternate fixture','slot':1,'interaction_default':selected==alternateId},
        ];
      case '/v1/preferences/interaction-profile':
        selected=body!['profileId'] as String;
        return null;
      case '/v1/media/capabilities':
        return {'uploadEnabled':false,'syntheticOnly':true,'publicationEnabled':false};
      case '/v1/social/feed':
      case '/v1/channels':
      case '/v1/messenger/groups':
      case '/v1/messenger/direct':
      case '/v1/notifications':
      case '/v1/media/assets':
        if(!approved||profile!=selected||token==null){throw const ApiError(403);}
        return {'items':[]};
      case '/v1/auth/logout':
        return null;
      default:
        throw StateError('Unexpected fixture route: $path');
    }
  }
}
void phoneSize(WidgetTester tester){
  tester.view.devicePixelRatio=1;
  tester.view.physicalSize=const Size(390,844);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}
Future<void> destination(WidgetTester tester,int index)async{
  await tester.tap(find.byType(NavigationDestination).at(index));
  await tester.pumpAndSettle();
}
void main(){
  testWidgets('verified fixture opens each section and uses selected profile',(tester)async{
    phoneSize(tester);
    final api=NavigationGateway();
    final session=Session(api);
    await session.login('fixture@example.test','fixture-password');
    await tester.pumpWidget(LahosApp(session:session));
    await tester.pumpAndSettle();
    expect(find.byType(FeedScreen),findsOneWidget);
    await destination(tester,1);
    expect(find.byType(ChannelsScreen),findsOneWidget);
    await destination(tester,2);
    expect(find.textContaining('Shorts ainda está indisponível'),findsOneWidget);
    await destination(tester,3);
    expect(find.byType(MessengerScreen),findsOneWidget);
    await destination(tester,4);
    expect(find.byType(ProfileScreen),findsOneWidget);
    await tester.ensureVisible(find.text('Usar este perfil'));
    await tester.tap(find.text('Usar este perfil'));
    await tester.pumpAndSettle();
    expect(session.selectedProfile,alternateId);
    await destination(tester,0);
    expect(api.calls.lastWhere((c)=>c['path']=='/v1/social/feed')['profile'],alternateId);
    await tester.tap(find.byTooltip('Notificações'));
    await tester.pumpAndSettle();
    expect(find.byType(NotificationsScreen),findsOneWidget);
    await tester.tap(find.byTooltip('Minhas mídias'));
    await tester.pumpAndSettle();
    expect(find.byType(MediaScreen),findsOneWidget);
    expect(find.textContaining('Envio indisponível'),findsOneWidget);
    expect(find.text('Enviar para processamento'),findsNothing);
    expect(tester.takeException(),isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('authorization refresh hides every social destination when age is no longer approved',(tester)async{
    phoneSize(tester);
    final api=NavigationGateway();
    final session=Session(api);
    await session.login('fixture@example.test','fixture-password');
    await tester.pumpWidget(LahosApp(session:session));
    await tester.pumpAndSettle();
    expect(find.byType(NavigationBar),findsOneWidget);
    api.approved=false;
    await tester.tap(find.byTooltip('Consultar autorização'));
    await tester.pumpAndSettle();
    expect(session.phase,Phase.ageRequired);
    expect(find.byType(NavigationBar),findsNothing);
    expect(find.text('Confirme sua maioridade'),findsOneWidget);
    expect(session.profiles,isEmpty);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
