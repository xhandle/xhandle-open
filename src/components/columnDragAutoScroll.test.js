import {createColumnDragAutoScroll} from './columnDragAutoScroll';
function fixture() {
 const viewport={scrollLeft:200,scrollWidth:1200,clientWidth:400,getBoundingClientRect:()=>({left:100,right:500,top:50,bottom:350})};
 let callback;
 const requestFrame=jest.fn(fn=>{callback=fn;return 1;});
 const cancelFrame=jest.fn(()=>{callback=null;});
 const controller=createColumnDragAutoScroll(()=>viewport,{requestFrame,cancelFrame});
 const tick=time=>{const fn=callback;callback=null;fn(time);};
 return {viewport,controller,requestFrame,cancelFrame,tick};
}
test('continues scrolling at either edge without more pointer movement and changes direction',()=>{
 const {viewport,controller,tick}=fixture();
 controller.update(495,100);tick(0);const first=viewport.scrollLeft;tick(16);expect(viewport.scrollLeft).toBeGreaterThan(first);
 controller.update(105,100);tick(32);expect(viewport.scrollLeft).toBeLessThan(first+1);
 controller.stop();
});
test('stops in the center, outside the viewport, on cancellation, and clamps to scroll limits',()=>{
 const {viewport,controller,tick,cancelFrame,requestFrame}=fixture();
 viewport.scrollLeft=799;controller.update(500,100);tick(0);expect(viewport.scrollLeft).toBe(800);
 controller.update(100,100);viewport.scrollLeft=1;tick(16);expect(viewport.scrollLeft).toBe(0);
 controller.update(300,100);expect(cancelFrame).toHaveBeenCalled();
 const calls=requestFrame.mock.calls.length;controller.update(510,100);controller.update(495,400);expect(requestFrame).toHaveBeenCalledTimes(calls);
 controller.update(495,100);controller.stop();expect(cancelFrame).toHaveBeenCalledTimes(2);
});
