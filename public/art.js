// 手繪蠟筆風小動物怪盜（全部是自己畫的 SVG，動物和「笨蛋魔法師」是同一組）
const CRAYON = '#2b2422';
const spark = (x, y, r, c = '#ffd45e') => `<path d="M${x} ${y - r}Q${x + r * .18} ${y - r * .18} ${x + r} ${y}Q${x + r * .18} ${y + r * .18} ${x} ${y + r}Q${x - r * .18} ${y + r * .18} ${x - r} ${y}Q${x - r * .18} ${y - r * .18} ${x} ${y - r}Z" fill="${c}" stroke-width="1.6"/>`;
const flower = (x, y, r, c) => `<g stroke-width="1.8">${[0, 72, 144, 216, 288].map(d => `<circle cx="${(x + r * .75 * Math.sin(d * Math.PI / 180)).toFixed(1)}" cy="${(y - r * .75 * Math.cos(d * Math.PI / 180)).toFixed(1)}" r="${r * .55}" fill="${c}"/>`).join('')}<circle cx="${x}" cy="${y}" r="${r * .42}" fill="#ffd45e"/></g>`;
const nostrils = (x, y, g = 4) => `<path d="M${x - g} ${y}v1.500M${x + g} ${y}v1.500" fill="none" stroke-width="3.400"/>`;
// 每款：底色、名稱、身體顏色；back 在身體後面，front 在身體上面，mouth 是平常的嘴，eyes 是兩眼位置
const LOOKS = [
  { bg: '#c4e4f1', name: '企鵝', fill: '#5f759e', back: '<path d="M50 26c-2-7 2-12 6-15 0 5 2 6 7 4-2 4-1 7 0 11Z" fill="#5f759e"/>',
    front: '<path d="M56 43c-7-10-29-8-31 11-2 21 10 39 32 39 19 0 32-17 30-38-2-19-23-22-31-12Z" fill="#fffdf7" stroke-width="2.800"/><path d="M19 79c21 12 52 13 77-3l1 8c-22 15-54 16-74 4Z" fill="#ef6f6a" stroke-width="3.200"/><path d="M76 86l3 14 9-3-4-14Z" fill="#ef6f6a" stroke-width="3"/>',
    mouth: '<path d="M48 60c4-5 11-6 16-1-4 7-11 8-16 1Z" fill="#ffab3d" stroke-width="2.800"/>', deco: '<g fill="none" stroke="#6fa8dc" stroke-width="2.500"><path d="M13 19v14M7 22.500l12 7M19 22.500l-12 7M105 13v14M99 16.500l12 7M111 16.500l-12 7"/></g>' },
  { bg: '#ffe08f', name: '小雞', fill: '#fffdf7', back: '<path d="M40 30c-6-9 3-17 9-10 0-11 13-13 15-2 7-7 15 1 8 13Z" fill="#ef5f55"/>',
    front: '<path d="M17 66c4 3 12 3 16-1M98 63c-4 4-11 5-15 1" fill="none"/>', mouth: '<path d="M46 60c5-6 14-7 20-1-5 7-14 8-20 1Z" fill="#ffab3d" stroke-width="2.800"/><path d="M46 60q10 2 20-1" stroke-width="2.200"/><path d="M53 66c-4 7 6 9 6 0" fill="#ef5f55" stroke-width="2.600"/>',
    deco: `<path d="M14 13c5 0 8 8 8 12a8 8 0 0 1-16 0c0-4 3-12 8-12Z" fill="#fff" stroke-width="2"/>${spark(104, 22, 7)}` },
  { bg: '#cfe3ff', name: '小狗', fill: '#f8e2c0', front: '<ellipse cx="70" cy="52" rx="11" ry="12" fill="#dba878" stroke="none"/><path d="M34 29C20 22 9 32 8 47c-1 10 1 17 6 18 7 1 9-8 12-16 2-7 6-12 8-20ZM80 28c14-7 26 2 28 17 1 10-1 17-6 18-7 1-9-7-12-15-3-7-8-12-10-20Z" fill="#b07a50"/>',
    mouth: '<path d="M52 65c0 9 9 9 9 0Z" fill="#ff8f8a" stroke-width="2.400"/><path d="M48 63q4 4.500 8.500 0 4 4.500 8.500 0"/>', nose: '<ellipse cx="56" cy="58" rx="4.800" ry="3.400" fill="#2b2422" stroke="none"/>', mouthY: 6,
    deco: '<path d="M98 12c-1-5 6-6 6-2 4-2 7 4 3 6l-8 9c1 5-6 6-6 2-4 2-7-4-3-6Z" fill="#fff" stroke-width="2"/>' },
  { bg: '#ffdbe6', name: '小豬', fill: '#ffc6d0', back: '<path d="M102 73c10 2 13-8 7-9-5 0-5 7 1 8 3 0 5-1 6-3" fill="none" stroke-width="3.400"/>', front: '<path d="M25 39C20 28 20 19 23 15c8 0 16 5 20 12M71 26c4-7 11-12 19-12 3 5 3 14-1 23" fill="#ff9db0"/><ellipse cx="56" cy="60" rx="12" ry="8.500" fill="#ff9db0" stroke-width="3"/>',
    nose: nostrils(56, 59), mouth: '<path d="M50 73q6 5 12 0"/>', mouthY: 13, deco: `${flower(11, 26, 7, '#fff')}<path d="M106 22c-9-6-2-14 1-7 5-6 11 2-1 7Z" fill="#ff8fa6" stroke-width="1.800"/>` },
  { bg: '#e3d6f8', name: '兔子', fill: '#fffdf7', back: '<path d="M33 32C23 14 25 1 33 1c9 0 14 13 14 27ZM68 27C67 12 73 0 81 1c8 1 8 16 0 31Z" fill="#fffdf7"/><path d="M34 9c1 6 3 10 5 15M79 9c-1 6-3 10-5 14" fill="none" stroke="#ffb3c4" stroke-width="5"/>',
    mouth: '<path d="M52 66v6h8v-6Z" fill="#fff" stroke-width="2.200"/><path d="M48 63q4 4 8 0 4 4 8 0"/>', nose: '<path d="M53 57.500h6l-3 3.500Z" fill="#ff8fa6" stroke-width="2.200"/>', mouthY: 6,
    deco: '<path d="M99 16l12 5-15 13c-3-6 0-13 3-18Z" fill="#ff9a4c" stroke-width="2"/><path d="M105 17l1-9M108 19l8-5" fill="none" stroke="#6fae6a" stroke-width="3"/>' },
  { bg: '#d3ecc4', name: '小牛', fill: '#fffdf7', back: '<path d="M31 32C22 26 20 17 24 11c3 6 9 9 16 12ZM81 30c9-5 11-14 7-20-3 6-9 9-16 12Z" fill="#f3dca8"/><path d="M24 40C15 32 6 33 4 40c4 7 12 9 18 6ZM91 38c9-8 18-7 20 0-4 7-12 9-18 6Z" fill="#fffdf7"/>',
    front: '<path d="M61 26c14-1 28 5 34 18 3 8-1 16-9 17-12 1-15-8-17-16-2-7-10-10-8-19ZM17 74c6-3 13 1 14 8 0 5-2 8-5 9-5-4-8-10-9-17Z" fill="#5a504c" stroke="none"/><circle cx="69.800" cy="53" r="6" fill="#fffdf7" stroke="none"/><ellipse cx="56" cy="65" rx="17" ry="10" fill="#ffc9c9" stroke-width="3"/>',
    nose: nostrils(56, 62, 6), mouth: '<path d="M51 69q5 4 10 0"/>', mouthY: 8, cheeks: 66, deco: `${flower(12, 20, 7, '#fff')}${flower(107, 18, 6, '#ffe6a3')}` },
  { bg: '#cfe9e6', name: '綿羊', fill: '#fffdf7', back: '<g fill="#fffdf7"><circle cx="20" cy="50" r="10"/><circle cx="17" cy="70" r="10"/><circle cx="27" cy="88" r="10"/><circle cx="46" cy="96" r="10"/><circle cx="67" cy="96" r="10"/><circle cx="87" cy="86" r="10"/><circle cx="98" cy="69" r="10"/><circle cx="95" cy="49" r="10"/></g>', bare: 1,
    front: '<path d="M27 48C16 44 9 49 10 56c6 5 14 4 19 0ZM85 46c11-4 18 1 17 8-6 5-14 4-19 0Z" fill="#e9c6a6"/><path d="M56 36c-19 0-31 10-31 25s13 24 31 24 31-10 31-25-12-24-31-24Z" fill="#f8dfc6" stroke-width="3.200"/><path d="M29 47c-9-2-8-14 1-14-2-10 10-14 16-7 3-9 16-9 19-1 6-7 18-2 16 7 9 0 11 12 2 15-5 5-12 2-14-2-4 6-12 5-14 0-4 5-11 5-14 0-3 4-8 5-12 2Z" fill="#fffdf7"/>',
    mouth: '<path d="M48 65q4 4 8 0 4 4 8 0"/>', nose: '<path d="M53 60h6l-3 3Z" fill="#2b2422" stroke-width="2"/>', mouthY: 8, eyeY: 3, cheeks: 67, deco: `${spark(107, 20, 7)}<path d="M4 25c0-5 7-6 8-2 4-4 11-1 9 4 3 2 1 6-2 6H6c-4 0-5-5-2-8Z" fill="#fff" stroke-width="2"/>` },
  { bg: '#ffe9a8', name: '青蛙', fill: '#93d18c', front: '<path d="M27 83c12 10 42 11 57-2-4 9-16 16-28 16-11 0-23-4-29-14Z" fill="#dff3c8" stroke="none"/><circle cx="35" cy="28" r="12.500" fill="#93d18c"/><circle cx="76" cy="26" r="12.500" fill="#93d18c"/><circle cx="35" cy="28" r="7.500" fill="#fff" stroke="none"/><circle cx="76" cy="26" r="7.500" fill="#fff" stroke="none"/>',
    eyes: [35, 28, 76, 26], mouth: '<path d="M36 54q20 20 41-1-6 22-21 22T36 54Z" fill="#ff8f8a"/>', nose: nostrils(56, 49, 3), cheeks: 58,
    deco: '<path d="M107 39c6 8 9 11 9 16a8 8 0 0 1-16 0c0-5 2-8 7-16Z" fill="#a5d9f1" stroke-width="1.800"/><circle cx="10" cy="28" r="5" fill="#bfeee9" stroke-width="1.800"/><circle cx="8" cy="14" r="3" fill="#bfeee9" stroke-width="1.800"/>' },
  { bg: '#f7e0b0', name: '猴子', fill: '#c48f62', back: '<circle cx="14" cy="54" r="10" fill="#c48f62"/><circle cx="103" cy="51" r="10" fill="#c48f62"/><path d="M12 50c-4 2-4 7 0 9M105 47c4 2 4 7 0 9" fill="none" stroke="#f6d9b8" stroke-width="4"/><path d="M48 27c-3-8 1-14 6-15 0 4 2 6 4 7 2-5 6-7 10-6-3 4-3 8-4 14Z" fill="#8c5f3d"/>',
    front: '<path d="M56 41c-7-9-27-6-28 11-1 14 7 26 28 26 20 0 28-13 27-27-2-15-20-18-27-10Z" fill="#fbe3c6" stroke-width="2.800"/>', nose: nostrils(56, 57, 2.500), mouthY: 5,
    deco: '<path d="M8 17c2 10 9 15 19 13-3 5-10 7-16 4C5 31 4 23 8 17Z" fill="#ffd94f" stroke-width="2"/>' },
  { bg: '#dfe8b8', name: '熊貓', fill: '#fffdf7', back: '<circle cx="27" cy="29" r="11" fill="#4a4341"/><circle cx="87" cy="27" r="11" fill="#4a4341"/>', eyeColor: '#fff',
    front: '<ellipse cx="39" cy="55" rx="9.500" ry="11" transform="rotate(28 39 55)" fill="#4a4341" stroke="none"/><ellipse cx="72" cy="53.500" rx="9.500" ry="11" transform="rotate(-28 72 53.500)" fill="#4a4341" stroke="none"/>',
    mouth: '<path d="M48 66q4 4 8 0 4 4 8 0"/>', nose: '<ellipse cx="56" cy="61" rx="4" ry="2.800" fill="#2b2422" stroke="none"/>', mouthY: 9, cheeks: 69, deco: `<path d="M107 8v26M107 21l9-6M107 28l-9-6" fill="none" stroke="#6fae6a" stroke-width="4"/>${spark(9, 18, 6)}` },
];
// 線條的蠟筆顆粒，只在大圖使用
const GRAIN = '<filter id="crayon" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="2" seed="4" result="w"/><feDisplacementMap in="SourceGraphic" in2="w" scale="2.600" xChannelSelector="R" yChannelSelector="G" result="d"/><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="8"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -5 4.350"/><feComposite in="d" operator="in"/></filter>';
function animal(i, mood = 'ok', big = false) {
  const L = LOOKS[i] || LOOKS[0], dy = L.eyeY || 0, my = L.mouthY || 0, cy = L.cheeks || 62;
  const [lx, ly, rx, ry] = L.eyes || [40.6, 54.6 + dy, 69.8, 53.2 + dy], ink = CRAYON;
  const cross = (x, y) => `<path d="m${x - 3} ${y - 3} 6 6m0-6-6 6"/>`, smile = (x, y) => `<path d="M${x - 4} ${y + 1.5}c1.500-4 6.500-4 8 0"/>`;
  const eyes = mood === 'ko' ? cross(lx, ly) + cross(rx, ry) : mood === 'win' ? smile(lx, ly) + smile(rx, ry) : `<g fill="${ink}" stroke="none"><ellipse cx="${lx}" cy="${ly}" rx="3.200" ry="3.100"/><ellipse cx="${rx}" cy="${ry}" rx="3.200" ry="3.100"/></g>`;
  const mx = (lx + rx) / 2, k = (rx - lx) / 29.2, tilt = Math.atan2(ry - ly, rx - lx) * 180 / Math.PI;
  const mask = `<g transform="translate(${mx.toFixed(1)} ${((ly + ry) / 2).toFixed(1)}) rotate(${tilt.toFixed(1)}) scale(${k.toFixed(2)} ${Math.min(k, 1.15).toFixed(2)})" stroke-width="2.6"><path d="M-29-5C-23-14-8-13 0-7 8-13 23-14 29-5 30 7 14 13 0 5-14 13-30 7-29-5Z" fill="#4d5f97"/><path d="M-26-5c5-5 13-6 20-3" fill="none" stroke="#8fa2d6" stroke-width="2"/></g><g fill="#fffdf7" stroke="none"><ellipse cx="${lx}" cy="${ly}" rx="6.6" ry="5.8"/><ellipse cx="${rx}" cy="${ry}" rx="6.6" ry="5.8"/></g>`;
  const beak = i === 0 || i === 1;
  const mouth = mood === 'ko' && !beak ? `<path d="M48 ${62 + my}c3-4 5 3 8 0s4 2 7 0"/>` : L.mouth || `<path d="M51 ${55.5 + my}c4-1.500 8-1.700 10-1 2 2 .5 9.500-4.500 10.500-5 .5-6.500-5-5.500-9.500Z" fill="#ff8f8a" stroke-width="2.600"/>`;
  const body = L.bare ? `<path d="M56 24C36 24 16 44 16 68c0 18 18 32 40 32s42-12 44-34C100 42 78 24 56 24Z" fill="${L.fill}" stroke="none"/>`
    : `<path d="M56 24C44 24 35 28 28 35 18 45 14 56 14.600 68 15 80 20 90 30 95c8 4 17 5 27 5 15-1 33-10 40-21 6-10 6-23-1-35-6-10-22-20-40-20Z" fill="${L.fill}"/><path d="M95 58c2 14-6 27-26 34" fill="none" stroke="#8a5a2a" stroke-opacity=".13" stroke-width="5"/><path d="M83 31c8 5 13 12 15.500 19 4 11 3 21-2.500 29-5 8-15 14-26 18" fill="none" stroke-width="5.400"/>`;
  return `<svg class="cat${big ? ' big' : ''}" viewBox="0 0 120 120" aria-hidden="true" stroke="${CRAYON}" stroke-width="3.800" stroke-linecap="round" stroke-linejoin="round">${big ? GRAIN : ''}
<path d="M60 7c33-1 53 22 53 54 0 33-22 53-54 52C26 113 6 92 7 60 8 27 28 8 60 7Z" fill="${L.bg}" stroke="none"/>
<g ${big ? 'filter="url(#crayon)"' : ''}><g class="deco">${L.deco}</g><g transform="translate(2 3)">${L.back || ''}${body}
${L.front || ''}${mask}
<g fill="none" stroke-width="3"><g ${mood === 'ok' ? '' : `stroke="${ink}"`}>${eyes}</g>${L.nose || ''}${mouth}</g>
<g fill="#ff9fae" fill-opacity=".6" stroke="none"><ellipse cx="29" cy="${cy}" rx="5" ry="3.600"/><ellipse cx="82" cy="${cy - 2}" rx="5" ry="3.600"/></g></g></g></svg>`;
}

// 封面的金庫，動物們從後面探頭
const SAFE = `<svg class="safe" viewBox="0 0 240 220" aria-hidden="true" stroke="${CRAYON}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${GRAIN.replace('id="crayon"', 'id="crayonSafe"').replace('scale="2.600"', 'scale="4"')}
<g filter="url(#crayonSafe)">
<path d="M44 194l-6 18h26l4-16M176 196l4 16h26l-6-18" fill="#5b6a99"/>
<path d="M26 30C28 18 36 13 48 12c50-4 98-3 146 1 12 1 20 7 21 19 4 48 3 96-1 144-1 12-8 19-20 20-49 4-98 4-147 0-12-1-20-8-21-20-4-49-4-98 0-146Z" fill="#8ea3d8"/>
<path d="M46 40c1-6 5-9 11-9 42-3 84-3 126 1 6 0 10 4 11 10 3 42 3 83-1 125-1 6-4 9-10 10-42 3-84 3-126 0-6-1-10-4-10-10-4-43-4-85-1-127Z" fill="#b9c8ee"/>
<path d="M62 48c14-3 29-4 44-4M58 62c0-3 0-5 1-8" fill="none" stroke="#fffdf7" stroke-width="6"/>
<path d="M36 62h16M36 146h16" stroke-width="11"/><path d="M37 62h14M37 146h14" stroke="#ffd45e" stroke-width="5"/>
<path d="M118 56c27-1 48 19 49 46 1 28-19 50-47 51-28 0-49-20-50-47 0-28 20-50 48-50Z" fill="#ffd45e"/>
<path d="M119 72c18 0 31 13 32 31 0 18-13 33-31 33s-33-13-33-31 13-33 32-33Z" fill="#fffdf7"/>
<g stroke-width="4"><path d="M119 60v7M160 104h-7M119 149v-7M78 105h7M148 74l-5 5M149 134l-5-5M90 134l5-5M90 75l5 5"/></g>
<path d="M119 104l15-17" stroke="#d9473d" stroke-width="7"/><circle cx="119" cy="104" r="8" fill="#ef6f6a" stroke-width="4"/>
<path d="M176 88v34" stroke-width="13"/><path d="M176 89v32" stroke="#fffdf7" stroke-width="5"/>
</g></svg>`;

// 小圖示：警報線、感應器、道具
const draw = (inner, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 48 48" aria-hidden="true" stroke="${CRAYON}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const ALARM_ICO = draw('<path d="M21 8c2-4 5-4 7 0l15 27c2 4 0 7-4 7-10 1-20 1-30 0-4 0-6-3-4-7Z" fill="#fffdf7"/><path d="M24.500 18v11" stroke="#d13c32" stroke-width="5"/><path d="M24.500 35.500v.1" stroke="#d13c32" stroke-width="5.500"/>');
const SENSOR_ICO = draw('<path d="M23 5c1-1 2-1 3 0l17 17c1 1 1 2 0 3L26 43c-1 1-2 1-3 0L5 26c-1-1-1-2 0-3Z" fill="#ffc53a"/><path d="M15 22l8-8" stroke="#fffdf7" fill="none"/>');
const GADGET_ART = {
  scope: draw('<path d="M8 20c-1-6 3-10 8-10s7 3 8 5c1-2 3-5 8-5s9 4 8 10l2 10c1 6-3 10-8 10s-8-4-8-8h-4c0 4-3 8-8 8s-9-4-8-10Z" fill="#5b6a99"/><circle cx="14" cy="29" r="6" fill="#a4e3a0"/><circle cx="34" cy="29" r="6" fill="#a4e3a0"/><path d="M11 27l3-2M31 27l3-2" stroke="#fffdf7" stroke-width="2"/>'),
  stetho: draw('<path d="M10 7c-3 0-4 2-4 5 0 9 4 15 10 15s10-6 10-15c0-3-1-5-4-5" fill="none"/><path d="M16 27c0 9 3 14 10 14s9-5 9-13" fill="none" stroke-width="7"/><path d="M16 27c0 9 3 14 10 14s9-5 9-13" fill="none" stroke="#6fb3e8" stroke-width="2.600"/><circle cx="36" cy="22" r="7" fill="#ffd45e"/><circle cx="36" cy="22" r="2.500" fill="#fffdf7" stroke-width="2"/>'),
  calm: draw('<path d="M9 30L28 10c5-5 12-3 14 2 1 4 0 7-3 10L20 40c-4 4-10 4-13 0-3-3-2-7 2-10Z" fill="#fffdf7"/><path d="M19 20L9 30c-4 3-5 7-2 10 3 4 9 4 13 0l10-10Z" fill="#ff8f8a"/><path d="M30 14c2-2 4-2 6-1" stroke="#cfe3ff" fill="none"/>'),
  smoke: draw('<path d="M13 40c-6 0-9-4-9-8s3-7 7-7c-1-6 3-10 8-10 3-6 14-7 17 1 5 0 9 4 8 9 4 8-2 15-9 15Z" fill="#dfe6f4"/><path d="M14 28c1-3 4-4 7-3M27 22c2-2 6-2 8 1M22 34c3-2 6-2 8 0" fill="none" stroke="#7d8bb0"/>'),
  pick: draw('<path d="M6 21c0-3 2-5 5-5h26c3 0 5 2 5 5l-1 17c0 2-2 4-4 4H11c-2 0-4-2-4-4Z" fill="#ef6f6a"/><path d="M17 16c0-8 14-8 14 0" fill="none"/><path d="M7 27h34" /><path d="M20 24h8v7h-8Z" fill="#ffd45e"/>'),
  note: draw('<path d="M9 9c10-2 20-2 30-1 1 8 1 15 0 22L30 41c-7 0-14 0-21-1C7 30 7 19 9 9Z" fill="#ffe08f"/><path d="M39 30c-4 0-7 0-9 1v10" fill="#fff3cf"/><path d="M15 17h17M15 24h16M15 31h9" fill="none" stroke-width="2.600"/>'),
  thermo: draw('<path d="M18 10c0-7 11-7 11 0v17c10 6 5 17-5.500 17S8 33 18 27Z" fill="#fffdf7"/><path d="M23.500 20v14" stroke="#e2574c" stroke-width="5"/><circle cx="23.500" cy="35" r="5" fill="#e2574c" stroke="none"/><path d="M36 11h6M36 18h4M36 25h6" fill="none"/>'),
};
