// Bundled locally so the app makes zero external requests.
// One shared three.js instance for both the 3D graph and its text labels.
import ForceGraph3D from '3d-force-graph';
import SpriteText from 'three-spritetext';
window.ForceGraph3D = ForceGraph3D;
window.SpriteText = SpriteText;
