/**
 * `frame5.js` (decided 10.12: a toy's frame is scaled to the screen). A work or a done project runs in a sandboxed frame that is
 * 640 by 480 pixels to the toy inside it. On a screen narrower than that the frame used to shrink, and the toy was wider than what
 * showed of it. This keeps the frame 640 pixels wide to the toy and scales the whole frame down to the room there is. It reads only
 * the width of the box the frame stands in: nothing of the page's words, and it loads nothing. Without it the page is as it was.
 */
export const FRAME_W = 640
export const FRAME_H = 480

export const FRAME_SCRIPT_V5 = `(function () {
  var W = ${FRAME_W}, H = ${FRAME_H}
  function fit() {
    var boxes = document.querySelectorAll('.work-frame')
    for (var n = 0; n < boxes.length; n++) {
      var box = boxes[n]
      var frame = box.querySelector('iframe')
      if (!frame) continue
      var room = box.clientWidth
      var s = room > 0 && room < W ? room / W : 1
      box.className = s < 1 ? 'work-frame scaled' : 'work-frame'
      frame.style.transform = s < 1 ? 'scale(' + s + ')' : ''
      box.style.height = s < 1 ? Math.round(H * s) + 'px' : ''
    }
  }
  fit()
  window.addEventListener('resize', fit)
})()
`
