import 'dart:typed_data' as typed;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';
import 'package:lahos_app/features/feed.dart';
import 'navigation_test.dart' show NavigationGateway,publicId,phoneSize;

String postId(int n)=>'10000000-0000-4000-8000-${n.toString().padLeft(12,'0')}';
Json post(int n)=>{'id':postId(n),'profileId':publicId,'text':'Publicação fictícia $n','createdAt':'2026-01-01T00:00:00Z','likes':0,'liked':false,'comments':0,'editedAt':null};
class FeedGateway extends NavigationGateway{
  int continuationStatus=200;
  bool emptyFirst=false,many=false,forbidden=false;
  int feedCalls=0;
  bool liked=false;
  bool removedBlock=false;
  static final blockId=postId(900);
  String? edited;
  @override Future<dynamic> call(String method,String path,{String? token,String? profile,Json? body,Map<String,String>? query,typed.Uint8List? binary,String? mediaKind})async{
    if(path=='/v1/social/feed'){
      feedCalls++;
      if(forbidden)throw const ApiError(403);
      final cursor=query?['cursor'];
      if(cursor==null){
        if(many)return {'items':List.generate(12,(i)=>post(i+1)),'nextCursor':null};
        return {'items':emptyFirst?[]:[post(1)],'nextCursor':postId(1)};
      }
      if(continuationStatus!=200)throw ApiError(continuationStatus);
      return {'items':emptyFirst?[post(2)]:[post(1),post(2)],'nextCursor':null};
    }
    if(path=='/v1/social/blocks')return {'items':removedBlock?[]:[{'blockId':blockId,'targetProfileId':postId(901),'createdAt':'2026-01-01T00:00:00Z'}],'nextCursor':null};
    if(path=='/v1/social/blocks/$blockId'&&method=='DELETE'){removedBlock=true;return null;}
    if(path=='/v1/social/profile-cards')return {'items':[{'profileId':publicId,'displayName':'Public fixture','bio':null}]};
    if(path.startsWith('/v1/social/posts/')&&path.endsWith('/comments'))return {'items':[],'nextCursor':null};
    if(path.endsWith('/like')){liked=method=='PUT';return null;}
    if(path.startsWith('/v1/social/posts/')&&method=='PUT'){edited=body!['text'] as String;}
    if(path.startsWith('/v1/social/posts/')&&(method=='GET'||method=='PUT'))return {...post(int.parse(path.split('-').last)),'likes':liked?1:0,'liked':liked,if(edited!=null)...{'text':edited,'editedAt':'2026-01-02T00:00:00Z'}};
    return super.call(method,path,token:token,profile:profile,body:body,query:query,binary:binary,mediaKind:mediaKind);
  }
}
Future<Session> mount(WidgetTester tester,FeedGateway api)async{
  phoneSize(tester);
  final s=Session(api);
  await s.login('fixture@example.test','fixture-password');
  await tester.pumpWidget(MaterialApp(home:Scaffold(body:FeedScreen(session:s))));
  await tester.pumpAndSettle();
  return s;
}
Future<void> tapLabel(WidgetTester tester,String label)async{
  final target=find.text(label);
  if(target.evaluate().isEmpty){
    await tester.scrollUntilVisible(target,180,scrollable:find.descendant(of:find.byType(ListView).first,matching:find.byType(Scrollable)).first);
  }else{await tester.ensureVisible(target);await tester.pumpAndSettle();}
  await tester.tap(target);await tester.pumpAndSettle();
}
void main(){
  testWidgets('empty filtered page waits for explicit continuation',(tester)async{
    final api=FeedGateway()..emptyFirst=true;
    final s=await mount(tester,api);
    try{
      expect(api.feedCalls,1);
      expect(find.textContaining('Nenhuma publicação visível'),findsOneWidget);
      await tapLabel(tester,'Carregar mais');
      expect(find.text('Publicação fictícia 2'),findsOneWidget);
      expect(api.feedCalls,2);
    }finally{await tester.pumpWidget(const SizedBox.shrink());s.dispose();}
  });
  testWidgets('temporary continuation failure preserves rows and retry deduplicates',(tester)async{
    final api=FeedGateway()..continuationStatus=503;
    final s=await mount(tester,api);
    try{
      await tapLabel(tester,'Carregar mais');
      expect(find.text('Publicação fictícia 1'),findsOneWidget);
      expect(find.text('Tentar novamente'),findsOneWidget);
      api.continuationStatus=200;
      await tapLabel(tester,'Tentar novamente');
      expect(find.text('Publicação fictícia 1'),findsOneWidget);
      if(find.text('Publicação fictícia 2').evaluate().isEmpty){await tester.scrollUntilVisible(find.text('Publicação fictícia 2'),120,scrollable:find.descendant(of:find.byType(ListView).first,matching:find.byType(Scrollable)).first);}
      expect(find.text('Publicação fictícia 2'),findsOneWidget);
      expect(api.feedCalls,3);
    }finally{await tester.pumpWidget(const SizedBox.shrink());s.dispose();}
  });
  testWidgets('permission failure clears already loaded content',(tester)async{
    final api=FeedGateway()..continuationStatus=403;
    final s=await mount(tester,api);
    try{
      await tapLabel(tester,'Carregar mais');
      expect(find.text('Publicação fictícia 1'),findsNothing);
      expect(find.text('Acesso indisponível para esta conta.'),findsOneWidget);
    }finally{await tester.pumpWidget(const SizedBox.shrink());s.dispose();}
  });
  testWidgets('card like and edit use server state without reloading feed',(tester)async{
    final api=FeedGateway()..many=true;
    final s=await mount(tester,api);
    try{
      final first=find.byKey(ValueKey(postId(1)));
      final like=find.descendant(of:first,matching:find.text('0 · Curtir'));
      await tester.ensureVisible(like);await tester.pumpAndSettle();await tester.tap(like);await tester.pumpAndSettle();
      expect(api.liked,isTrue);
      expect(find.descendant(of:first,matching:find.text('1 · Descurtir')),findsOneWidget);
      final menu=find.descendant(of:first,matching:find.byTooltip('Opções da publicação'));
      await tester.ensureVisible(menu);await tester.pumpAndSettle();
      expect(menu.hitTestable(),findsOneWidget);
      await tester.tap(menu);await tester.pumpAndSettle();
      await tester.tap(find.text('Editar publicação'));await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), 'Texto editado');
      await tester.pumpAndSettle();
      final save=find.widgetWithText(FilledButton,'Salvar');
      expect(tester.widget<FilledButton>(save).onPressed,isNotNull);
      await tester.tap(save);await tester.pumpAndSettle();
      expect(api.edited,'Texto editado');
      expect(find.text('Texto editado'),findsOneWidget);
      expect(api.feedCalls,1);
    }finally{await tester.pumpWidget(const SizedBox.shrink());s.dispose();}
  });
  testWidgets('outgoing blocks can be removed without typing a profile ID',(tester)async{
    final api=FeedGateway();
    final s=await mount(tester,api);
    try{
      await tapLabel(tester,'Gerenciar bloqueios');
      expect(find.text('Contas bloqueadas'),findsOneWidget);
      await tapLabel(tester,'Desbloquear');
      expect(api.removedBlock,isFalse);
      await tester.tap(find.text('Confirmar'));await tester.pumpAndSettle();
      expect(api.removedBlock,isTrue);
      expect(find.text('Nenhuma conta bloqueada.'),findsOneWidget);
      expect(api.feedCalls,2);
    }finally{await tester.pumpWidget(const SizedBox.shrink());s.dispose();}
  });
  testWidgets('return from post detail preserves scroll and does not refetch feed',(tester)async{
    final api=FeedGateway()..many=true;
    final s=await mount(tester,api);
    try{
      final text=find.text('Publicação fictícia 6');
      await tester.scrollUntilVisible(text,200,scrollable:find.descendant(of:find.byType(ListView).first,matching:find.byType(Scrollable)).first);
      final scrollable=tester.state<ScrollableState>(find.descendant(of:find.byType(ListView).first,matching:find.byType(Scrollable)).first);
      final position=scrollable.position.pixels;
      expect(position,greaterThan(0));
      final card=find.ancestor(of:text,matching:find.byType(Card)).first;
      final button=find.descendant(of:card,matching:find.text('Ver publicação e comentários'));
      await tester.ensureVisible(button);
      await tester.pumpAndSettle();
      expect(button.hitTestable(),findsOneWidget);
      final before=scrollable.position.pixels;
      await tester.tap(button);await tester.pumpAndSettle();
      expect(find.byType(PostDetail),findsOneWidget);
      await tester.tap(find.byTooltip('Voltar ao feed'));await tester.pumpAndSettle();
      expect(api.feedCalls,1);
      expect(tester.state<ScrollableState>(find.descendant(of:find.byType(ListView).first,matching:find.byType(Scrollable)).first).position.pixels,closeTo(before,1));
    }finally{await tester.pumpWidget(const SizedBox.shrink());s.dispose();}
  });
}
