import 'dart:async';
import 'realtime.dart';

// A hint is not a message. Coalesce bursts and recover missed events by
// periodically reloading authorized HTTP data while a screen is mounted.
class RefreshHints {
  final Realtime realtime;
  final bool Function(RealtimeEvent) matches;
  final void Function() refresh;
  StreamSubscription<RealtimeEvent>? _events;
  Timer? _periodic,_debounce;
  RefreshHints(this.realtime,this.matches,this.refresh){
    _events=realtime.events.listen((event){
      if(matches(event)&&_debounce==null){
        _debounce=Timer(const Duration(milliseconds:750),(){
          _debounce=null;refresh();
        });
      }
    });
    _periodic=Timer.periodic(const Duration(seconds:45),(_)=>refresh());
  }
  void dispose(){
    _periodic?.cancel();_debounce?.cancel();
    final events=_events;_events=null;
    if(events!=null){unawaited(events.cancel());}
  }
}
