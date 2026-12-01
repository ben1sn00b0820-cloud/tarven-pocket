// 視覺小說 模型的動作: what a VRM or Live2D model does when the story says so (揮手, 點頭, 鞠躬, 抱臂 …). Each 動作 has
// words that bring it on (found in the story right around a line, the way a 立繪's 動作 is, core/vn.js actionFor) and
// how it is done: for VRM, poses of the humanoid bones over time (any VRM has the same bones, so these fit all of
// them); for Live2D, the standard parameters every model has (the head and body: nodding, turning, bowing). Arm
// gestures on a Live2D model need motions made for it, so there the model's own motions are used when they are named
// for it. A VRM can also take motion files (.vrma) the user adds. Pure data and sampling; vn-model.js plays them.

import {actionFor} from './vn.js';

/** The arms hanging down, the pose every VRM 動作 starts from and goes back to (VRM 1.0 bone directions). */
export const VRM_REST = Object.freeze({
  leftUpperArm: [0, 0, -1.2], rightUpperArm: [0, 0, 1.2], leftLowerArm: [0, -.25, -.12], rightLowerArm: [0, .25, .12], leftHand: [0, 0, -.1], rightHand: [0, 0, .1],
});
/** A pose for the right side, mirrored onto the left (x stays, y and z turn the other way). */
const both = pose => {
  const out = {...pose};
  for (const [bone, r] of Object.entries(pose)) if (bone.startsWith('right')) out['left' + bone.slice(5)] = [r[0], -r[1], -r[2]];
  return out;
};
const R = (x = 0, y = 0, z = 0) => [x, y, z];

/**
 * The built-in 動作. vrm: {keys: [[seconds, pose]], loop?: [from, to, times]} — a pose names bones ([x, y, z] radians,
 * VRM 1.0 directions; 'lift' is metres up); bones a 動作 does not name keep moving as they do. live2d: the same with
 * the standard parameters (angleX/Y/Z, body, bodyY, bodyZ in degrees; lift: share of the height up).
 */
export const MOVES = Object.freeze([
  {id: 'wave', label: '揮手', words: ['揮手', '招手', '擺手', '揮了揮手', '揮揮手', 'wave', 'waves', 'waving'],
    vrm: {keys: [[0, {}], [.35, {rightUpperArm: R(-.2, .35, .05), rightLowerArm: R(0, .3, -1.75), rightHand: R(0, 0, 0)}], [.6, {rightUpperArm: R(-.2, .35, .05), rightLowerArm: R(0, .3, -1.35), rightHand: R(0, 0, .2)}], [.85, {rightUpperArm: R(-.2, .35, .05), rightLowerArm: R(0, .3, -1.95), rightHand: R(0, 0, -.2)}], [1.1, {rightUpperArm: R(-.2, .35, .05), rightLowerArm: R(0, .3, -1.35), rightHand: R(0, 0, .2)}], [1.35, {rightUpperArm: R(-.2, .35, .05), rightLowerArm: R(0, .3, -1.95), rightHand: R(0, 0, -.2)}], [1.6, {rightUpperArm: R(-.2, .35, .05), rightLowerArm: R(0, .3, -1.6)}], [2, {}]]},
    live2d: {keys: [[0, {}], [.3, {armR: -1, angleZ: 6, body: 3}], [.55, {armR: -.25, angleZ: -2}], [.8, {armR: -1, angleZ: 6, body: 3}], [1.05, {armR: -.25, angleZ: -2}], [1.3, {armR: -1, angleZ: 6, body: 3}], [1.7, {}]]}},
  {id: 'nod', label: '點頭', words: ['點頭', '點了點頭', '點點頭', '頷首', 'nod', 'nods', 'nodding'],
    vrm: {keys: [[0, {}], [.2, {head: R(.28), neck: R(.08)}], [.45, {head: R(-.04)}], [.65, {head: R(.24), neck: R(.06)}], [.95, {}]]},
    live2d: {keys: [[0, {}], [.2, {angleY: -18}], [.45, {angleY: 4}], [.65, {angleY: -15}], [.95, {}]]}},
  {id: 'shake', label: '搖頭', words: ['搖頭', '搖了搖頭', '搖搖頭', 'shake her head', 'shakes her head', 'shake his head', 'shakes his head', 'shaking her head', 'shaking his head'],
    vrm: {keys: [[0, {}], [.18, {head: R(0, .35)}], [.4, {head: R(0, -.35)}], [.62, {head: R(0, .3)}], [.84, {head: R(0, -.2)}], [1.05, {}]]},
    live2d: {keys: [[0, {}], [.18, {angleX: 25}], [.4, {angleX: -25}], [.62, {angleX: 20}], [.84, {angleX: -12}], [1.05, {}]]}},
  {id: 'bow', label: '鞠躬', words: ['鞠躬', '鞠了一躬', '行禮', '欠身', '彎腰行禮', 'bow', 'bows', 'bowing'],
    vrm: {keys: [[0, {}], [.45, both({spine: R(.45), chest: R(.15), head: R(.2), rightUpperArm: R(-.15, 0, 1.25), rightLowerArm: R(0, .4, .1)})], [1.2, both({spine: R(.45), chest: R(.15), head: R(.2), rightUpperArm: R(-.15, 0, 1.25), rightLowerArm: R(0, .4, .1)})], [1.7, {}]]},
    live2d: {keys: [[0, {}], [.45, {angleY: -28, bodyY: -10}], [1.2, {angleY: -28, bodyY: -10}], [1.7, {}]]}},
  {id: 'hop', label: '蹦跳', words: ['跳起來', '蹦起來', '蹦了一下', '蹦蹦跳跳', '跳了起來', '雀躍', '蹦躂', 'jump', 'jumps', 'hop', 'hops', 'bounce'],
    vrm: {keys: [[0, {}], [.12, both({lift: 0, spine: R(.12), rightUpperArm: R(0, 0, 1.15)})], [.32, both({lift: .09, spine: R(-.05), rightUpperArm: R(0, 0, 1.05)})], [.5, both({lift: 0, spine: R(.1)})], [.68, both({lift: .06, rightUpperArm: R(0, 0, 1.08)})], [.85, {lift: 0}], [1.1, {}]]},
    live2d: {keys: [[0, {}], [.15, {lift: 0, angleY: -5, armR: -.3, armL: -.3}], [.32, {lift: .05, angleY: 6, armR: -.7, armL: -.7}], [.5, {lift: 0, armR: -.2, armL: -.2}], [.68, {lift: .03, armR: -.5, armL: -.5}], [.85, {lift: 0}], [1, {}]]}},
  {id: 'crossArms', label: '抱臂', words: ['抱臂', '抱著手臂', '抱起手臂', '抱起雙臂', '雙臂交叉', '雙手抱胸', '環抱雙臂', '抱胸', 'cross her arms', 'crosses her arms', 'crossed arms', 'arms crossed', 'folds her arms', 'folded arms'],
    vrm: {keys: [[0, {}], [0.45, both({rightUpperArm: R(-.2, .3, 1.1), rightLowerArm: R(0, 1.6, .6), rightHand: R(0, 0, 0), head: R(-.05, 0, .05)})], [2.6, both({rightUpperArm: R(-.2, .3, 1.1), rightLowerArm: R(0, 1.6, .6), rightHand: R(0, 0, 0), head: R(-.05, 0, .05)})], [3.1, {}]]},
    live2d: {keys: [[0, {}], [0.4, {armR: .9, armL: .9, angleY: 4, angleZ: -4, body: -3}], [2.4, {armR: .9, armL: .9, angleY: 4, angleZ: -4, body: -3}], [2.9, {}]]}},
  {id: 'handsHips', label: '叉腰', words: ['叉腰', '雙手叉腰', '叉著腰', 'hands on her hips', 'hands on his hips', 'hands on hips'],
    vrm: {keys: [[0, {}], [0.45, both({rightUpperArm: R(.2, -.6, .6), rightLowerArm: R(0, .4, 1.4), rightHand: R(0, 0, 0), spine: R(-.05)})], [2.4, both({rightUpperArm: R(.2, -.6, .6), rightLowerArm: R(0, .4, 1.4), rightHand: R(0, 0, 0), spine: R(-.05)})], [2.9, {}]]},
    live2d: {keys: [[0, {}], [0.4, {armR: -.35, armL: -.35, angleY: 6, bodyY: 4}], [2.2, {armR: -.35, armL: -.35, angleY: 6, bodyY: 4}], [2.7, {}]]}},
  {id: 'coverMouth', label: '捂嘴', words: ['捂嘴', '捂住嘴', '掩嘴', '掩著嘴', '捂著嘴', '掩口', '偷笑', 'covers her mouth', 'cover her mouth', 'covering her mouth', 'hand over her mouth'],
    vrm: {keys: [[0, {}], [0.4, {rightUpperArm: R(-.62, .35, 1.1), rightLowerArm: R(0, 1.8, -.05), rightHand: R(0, 0, 0), head: R(.08, -.1)}], [1.8, {rightUpperArm: R(-.62, .35, 1.1), rightLowerArm: R(0, 1.8, -.05), rightHand: R(0, 0, 0), head: R(.08, -.1)}], [2.3, {}]]},
    live2d: {keys: [[0, {}], [0.3, {armR: 1, angleY: -6, angleZ: 6}], [1.6, {armR: 1, angleY: -6, angleZ: 6}], [2, {}]]}},
  {id: 'point', label: '指著', words: ['指著', '指了指', '伸手一指', '指向', '用手指著', 'points at', 'pointing at', 'points to'],
    vrm: {keys: [[0, {}], [0.35, {rightUpperArm: R(-1.35, .1, 1.1), rightLowerArm: R(0, .1, 0), rightHand: R(0, 0, 0), head: R(0, -.12)}], [1.5, {rightUpperArm: R(-1.35, .1, 1.1), rightLowerArm: R(0, .1, 0), rightHand: R(0, 0, 0), head: R(0, -.12)}], [2, {}]]},
    live2d: {keys: [[0, {}], [.3, {angleX: -12, body: -5}], [1.3, {angleX: -12, body: -5}], [1.7, {}]]}},
  {id: 'shrug', label: '攤手', words: ['攤手', '攤了攤手', '聳肩', '聳了聳肩', '無奈地攤開手', 'shrug', 'shrugs', 'shrugged'],
    vrm: {keys: [[0, {}], [0.35, both({rightShoulder: R(0, 0, -.12), rightUpperArm: R(.2, 0, .8), rightLowerArm: R(0, 1.4, -.8), rightHand: R(0, 0, 0), head: R(-.04, 0, .18)})], [1.3, both({rightShoulder: R(0, 0, -.12), rightUpperArm: R(.2, 0, .8), rightLowerArm: R(0, 1.4, -.8), rightHand: R(0, 0, 0), head: R(-.04, 0, .18)})], [1.8, {}]]},
    live2d: {keys: [[0, {}], [0.3, {armR: -.6, armL: -.6, angleZ: 14, bodyZ: 3}], [1.2, {armR: -.6, armL: -.6, angleZ: 14, bodyZ: 3}], [1.6, {}]]}},
  {id: 'cheer', label: '舉起雙手', words: ['舉起雙手', '舉起手', '高舉雙手', '歡呼', '萬歲', '舉手', 'raises her hands', 'raises both hands', 'cheers', 'cheering'],
    vrm: {keys: [[0, {}], [.35, both({rightUpperArm: R(-.3, .3, -.55), rightLowerArm: R(0, .3, -.6), spine: R(-.06)})], [.6, both({rightUpperArm: R(-.3, .3, -.45), rightLowerArm: R(0, .3, -.4), lift: .03})], [.85, both({rightUpperArm: R(-.3, .3, -.6), rightLowerArm: R(0, .3, -.65), lift: 0})], [1.6, both({rightUpperArm: R(-.3, .3, -.55), rightLowerArm: R(0, .3, -.6)})], [2.1, {}]]},
    live2d: {keys: [[0, {}], [.3, {armR: -1, armL: -1, angleY: 10, lift: .02}], [.6, {armR: -.8, armL: -.8, lift: 0}], [1.4, {armR: -1, armL: -1, angleY: 8}], [1.8, {}]]}},
  {id: 'think', label: '托腮', words: ['托腮', '托著下巴', '摸著下巴', '摸了摸下巴', '沉思', '思索', '若有所思', 'thinks', 'thinking', 'ponders', 'strokes her chin'],
    vrm: {keys: [[0, {}], [0.45, {rightUpperArm: R(-.66, .3, 1.1), rightLowerArm: R(0, 1.95, .05), rightHand: R(0, 0, 0), leftUpperArm: R(-.1, -.3, -1.1), leftLowerArm: R(0, -1.5, -.5), head: R(-.05, .1, .15)}], [2.6, {rightUpperArm: R(-.66, .3, 1.1), rightLowerArm: R(0, 1.95, .05), rightHand: R(0, 0, 0), leftUpperArm: R(-.1, -.3, -1.1), leftLowerArm: R(0, -1.5, -.5), head: R(-.05, .1, .15)}], [3.1, {}]]},
    live2d: {keys: [[0, {}], [0.45, {armR: .9, angleZ: 12, angleX: 8, angleY: 5}], [2.4, {armR: .9, angleZ: 12, angleX: 8, angleY: 5}], [2.9, {}]]}},
  {id: 'handChest', label: '手放胸口', words: ['按住胸口', '捂著胸口', '手放在胸口', '手按在胸前', '撫著胸口', '捂住心口', 'hand on her chest', 'hand over her heart', 'clutches her chest'],
    vrm: {keys: [[0, {}], [0.4, {rightUpperArm: R(-.3, .3, 1.1), rightLowerArm: R(0, 1.7, .2), rightHand: R(0, 0, 0), head: R(.1)}], [2, {rightUpperArm: R(-.3, .3, 1.1), rightLowerArm: R(0, 1.7, .2), rightHand: R(0, 0, 0), head: R(.1)}], [2.5, {}]]},
    live2d: {keys: [[0, {}], [0.4, {armR: .8, angleY: -8}], [1.8, {armR: .8, angleY: -8}], [2.2, {}]]}},
  {id: 'coverFace', label: '捂臉', words: ['捂臉', '捂住臉', '雙手捂臉', '捂著臉', '遮住臉', 'covers her face', 'covering her face', 'hides her face'],
    vrm: {keys: [[0, {}], [0.4, both({rightUpperArm: R(-.8, .3, 1.1), rightLowerArm: R(0, 1.6, 0), rightHand: R(0, 0, 0), head: R(.2), spine: R(.08)})], [2, both({rightUpperArm: R(-.8, .3, 1.1), rightLowerArm: R(0, 1.6, 0), rightHand: R(0, 0, 0), head: R(.2), spine: R(.08)})], [2.5, {}]]},
    live2d: {keys: [[0, {}], [0.35, {armR: 1, armL: 1, angleY: -20, angleX: -10, bodyY: -5}], [1.8, {armR: 1, armL: 1, angleY: -20, angleX: -10, bodyY: -5}], [2.2, {}]]}},
  {id: 'lookAway', label: '別過臉', words: ['別過臉', '別過頭', '扭過頭', '轉過頭去', '撇過頭', '扭頭', 'looks away', 'turns away', 'turned away'],
    vrm: {keys: [[0, {}], [.4, {head: R(.08, -.55, .05), neck: R(0, -.2), spine: R(0, -.12)}], [1.8, {head: R(.08, -.55, .05), neck: R(0, -.2), spine: R(0, -.12)}], [2.3, {}]]},
    live2d: {keys: [[0, {}], [.35, {angleX: -28, angleY: -6, body: -8}], [1.7, {angleX: -28, angleY: -6, body: -8}], [2.1, {}]]}},
  {id: 'tilt', label: '歪頭', words: ['歪頭', '歪了歪頭', '歪著頭', '偏了偏頭', 'tilts her head', 'tilts his head', 'head tilted'],
    vrm: {keys: [[0, {}], [.35, {head: R(0, .05, .32), neck: R(0, 0, .08)}], [1.4, {head: R(0, .05, .32), neck: R(0, 0, .08)}], [1.8, {}]]},
    live2d: {keys: [[0, {}], [.3, {angleZ: 22, angleX: 5}], [1.3, {angleZ: 22, angleX: 5}], [1.7, {}]]}},
]);
export const moveById = id => MOVES.find(m => m.id === id) || null;

const ease = t => t * t * (3 - 2 * t);
/**
 * Where a 動作 is at time t (seconds): {pose, done} — each thing it names, eased between its keys (a thing a key does
 * not name is at rest there: the arms hanging, the rest zero). part: 'vrm' or 'live2d'.
 */
export function samplePose(move, t, part = 'vrm') {
  const keys = move?.[part]?.keys;
  if (!keys?.length) return {pose: {}, done: true};
  const end = keys.at(-1)[0];
  if (t >= end) return {pose: {}, done: true};
  let i = 0;
  while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
  const [t0, a] = keys[i], [t1, b] = keys[i + 1], k = ease(Math.min(1, Math.max(0, (t - t0) / Math.max(1e-6, t1 - t0))));
  const names = new Set(keys.flatMap(([, p]) => Object.keys(p))), pose = {};
  const rest = name => part === 'vrm' ? (name === 'lift' ? 0 : VRM_REST[name] || [0, 0, 0]) : 0;
  for (const name of names) {
    const from = a[name] ?? rest(name), to = b[name] ?? rest(name);
    pose[name] = Array.isArray(from) ? from.map((v, n) => v + (to[n] - v) * k) : from + (to - from) * k;
  }
  return {pose, done: false};
}

/**
 * The 動作 a line brings, from the story right around it (the words of the built-in ones, then the user's): {id,
 * label, word, where} or null. extra: more 動作 ([{id, label, words}], a VRM's motion files or a Live2D model's own).
 * A user's 動作 named like a built-in one (their words) go first.
 */
export function moveFor({emotion = '', context = '', after = '', name = '', names = []} = {}, extra = []) {
  const all = [...(extra || []).filter(a => a?.words?.length), ...MOVES];
  const hit = actionFor(all, {emotion: '', context, after, name, names});
  void emotion;
  return hit ? {id: hit.action.id, label: hit.action.label, word: hit.word, where: hit.where} : null;
}
