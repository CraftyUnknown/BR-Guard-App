import '@fontsource-variable/overpass';
import { dangerView } from '../../web/src/drive.js';
import './danger.css';

const box = document.getElementById('danger');
let state = null;
// Keeps one element, so that the flashing does not start anew with every number.
const draw = () => dangerView(box, state?.drive);
window.overlay.onState((next) => {
  state = next;
  draw();
});
setInterval(draw, 200);
