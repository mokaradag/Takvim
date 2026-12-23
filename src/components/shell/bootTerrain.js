/**
 * Açılış ekranının arazisi: iç içe yedigen eş yükselti eğrileri, zirveye çıkan
 * rota ve zirvedeki pusula iğnesi.
 *
 * Çizim tek bir tuval üzerinde yapılır. Üç boyutlu katmanlarla yapılan aynı
 * sahne, ekran kartı olmayan sanal masaüstlerinde saniyede on kareye düşüyordu.
 */
const RINGS = 18;
const BASE = 640;
const TOP = 34;
const PEAK = 400;
const DISTANCE = 1500;
const SIDES = 7;

/** Rotada iki eğri arasındaki ara nokta sayısı; dönüşler böylece yumuşar. */
const BENDS = 4;

/** Rotanın durakları: başlangıç, oturum, veriler, çalışma alanı (zirve). */
const CAMPS = [0, 6, 12, 18].map((ring) => ring * BENDS);
const SUMMIT = [46, -20, PEAK];

/** Haritanın eğilip araziye dönüştüğü açılış hareketi ve çıkış süresi (ms). */
export const INTRO_MS = 2300;
export const LEAVE_MS = 560;

const radians = (degrees) => degrees * Math.PI / 180;
const clamp = (value) => Math.max(0, Math.min(1, value));
const lerp = (from, to, ratio) => from + (to - from) * ratio;
const mix = (from, to, ratio) => from.map((value, index) => lerp(value, to[index], ratio));
const easeInOut = (value) => value < 0.5 ? 4 * value ** 3 : 1 - (2 - 2 * value) ** 3 / 2;
const rgb = (color, alpha = 1) => `rgb(${color.map(Math.round).join(' ')} / ${alpha.toFixed(3)})`;

const heights = Array.from({ length: RINGS }, (_, index) => index / (RINGS - 1));

function ringOutline(height, index) {
  const radius = TOP + (BASE - TOP) * (1 - height) ** 1.3;
  const turn = -90 + height * 30 + 6 * Math.sin(index * 1.7);
  const centre = [
    46 * height + 20 * Math.sin(index * 1.3) * (1 - height),
    -20 * height + 18 * Math.cos(index * 1.9) * (1 - height)
  ];
  const corners = Array.from({ length: SIDES }, (_, side) => {
    const angle = radians(turn + side * 360 / SIDES);
    const reach = radius * (1 + 0.05 * Math.sin(side * 2.4 + height * 5));
    return [centre[0] + Math.cos(angle) * reach, centre[1] + Math.sin(angle) * reach];
  });
  // Köşeler kurumsal yedigendeki gibi yuvarlatılır; kenarların ortası düzdür.
  return corners.flatMap((corner, side) => {
    const start = mix(corner, corners[(side + SIDES - 1) % SIDES], 0.28);
    const end = mix(corner, corners[(side + 1) % SIDES], 0.28);
    return [0, 0.2, 0.4, 0.6, 0.8, 1].map((ratio) => (
      mix(mix(start, corner, ratio), mix(corner, end, ratio), ratio)
    ));
  });
}

const rings = heights.map((height, index) => ({
  height,
  z: PEAK * height ** 1.25,
  outline: ringOutline(height, index)
}));

const angleGap = (from, to) => Math.abs((from - to + 540) % 360 - 180);

/** Rota ön yamaçta sağa sola dönerek çıkar ve zirvede biter. */
const bearings = rings.map(({ height, z, outline }, index) => {
  const target = 92 + 58 * Math.cos(index * 0.5 + 0.5) * (1 - height * 0.35);
  const heading = ([x, y]) => (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  let best = null;
  outline.forEach((point, step) => {
    const next = outline[(step + 1) % outline.length];
    for (let ratio = 0; ratio < 1; ratio += 0.1) {
      const candidate = mix(point, next, ratio);
      const gap = angleGap(heading(candidate), target);
      if (!best || gap < best.gap) best = { gap, candidate };
    }
  });
  return [...best.candidate, z];
});
bearings.push(SUMMIT);

const route = bearings.slice(0, -1).flatMap((point, index) => {
  const before = bearings[Math.max(0, index - 1)];
  const next = bearings[index + 1];
  const after = bearings[Math.min(bearings.length - 1, index + 2)];
  return Array.from({ length: BENDS }, (_, step) => {
    const t = step / BENDS;
    return point.map((value, axis) => 0.5 * (
      2 * value
      + (next[axis] - before[axis]) * t
      + (2 * before[axis] - 5 * value + 4 * next[axis] - after[axis]) * t ** 2
      + (3 * value - before[axis] - 3 * next[axis] + after[axis]) * t ** 3
    ));
  });
});
route.push(SUMMIT);

function camera({ width, height, intro, leave, time }) {
  const narrow = width < 760;
  const tilt = easeInOut(clamp(intro / 0.92));
  const dive = leave ** 2;
  const fit = narrow ? Math.min(width / 760, height / 1250) : Math.min(width / 1440, height / 860);
  const origin = narrow ? [width * 0.5, height * 0.4] : [width * 0.64, height * 0.34];
  const place = narrow ? [width * 0.52, height * 0.76] : [width * 0.69, height * 0.66];
  const angle = lerp(63 * tilt, 10, dive);
  const turn = radians(lerp(-38, 0, tilt) + 15 * Math.sin(time / 6200));
  const lift = -150 * (1 - tilt) * fit;
  const scale = lerp(lerp(0.62, 0.84, tilt), 4.6, dive) * fit;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const [tiltCos, tiltSin] = [Math.cos(radians(angle)), Math.sin(radians(angle))];
  const rise = easeInOut(clamp((intro - 0.12) / 0.88));
  const distance = DISTANCE * fit;

  return ([x, y, z]) => {
    const flatX = x * cos - y * sin;
    const flatY = x * sin + y * cos;
    const up = z * rise;
    const left = place[0] + flatX * scale;
    const top = place[1] + lift + (flatY * tiltCos - up * tiltSin) * scale;
    const depth = (flatY * tiltSin + up * tiltCos) * scale;
    const zoom = distance / Math.max(distance * 0.12, distance - depth);
    return [origin[0] + (left - origin[0]) * zoom, origin[1] + (top - origin[1]) * zoom, zoom * scale];
  };
}

function trace(context, points, closed) {
  context.beginPath();
  points.forEach(([x, y], index) => (index ? context.lineTo(x, y) : context.moveTo(x, y)));
  if (closed) context.closePath();
}

function drawRing(context, project, ring, { glow, shade }) {
  const points = ring.outline.map(([x, y]) => project([x, y, ring.z]));
  const xs = points.map(([x]) => x);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const { height } = ring;
  const surface = mix([15, 36, 90], [40, 88, 186], height);
  const light = context.createLinearGradient(left, 0, right, 0);
  light.addColorStop(0, rgb(mix(surface, [92, 146, 240], 0.2), 0.5 + 0.5 * clamp(height * 5)));
  light.addColorStop(1, rgb(mix(surface, [8, 22, 62], 0.34), 0.5 + 0.5 * clamp(height * 5)));

  // Üst katın alttakine düşen gölgesi kâğıt kesiği derinliğini verir.
  if (shade > 0 && height > 0) {
    context.save();
    context.translate(0, 7 * points[0][2] * shade);
    trace(context, points, true);
    context.fillStyle = rgb([5, 14, 44], 0.3 * shade);
    context.fill();
    context.restore();
  }
  trace(context, points, true);
  context.fillStyle = light;
  context.fill();
  context.strokeStyle = rgb(mix(mix([70, 108, 200], [74, 198, 204], height), [214, 238, 255], glow), 0.35 + 0.65 * clamp(height * 3 + glow));
  context.lineWidth = 1.1 + 1.1 * glow;
  context.stroke();
}

function drawRoute(context, project, { reached, time, leave, moving }) {
  const points = route.map(([x, y, z]) => project([x, y, z + 4]));
  const target = Math.min(reached + 1, CAMPS.length - 1);
  const from = CAMPS[reached];
  const to = CAMPS[target];
  context.lineJoin = 'round';
  context.lineCap = 'round';

  trace(context, points, false);
  context.strokeStyle = rgb([214, 226, 255], 0.34);
  context.lineWidth = 1.4;
  context.stroke();

  // Tamamlanan yol dolu çizilir; çıkışta kalan yol zirveye kadar tamamlanır.
  const done = leave > 0 ? lerp(from, CAMPS.at(-1), clamp(leave * 2.4)) : from;
  const section = (start, end) => {
    const list = [];
    for (let index = 0; index < points.length - 1; index += 1) {
      const enter = clamp(start - index);
      const exit = clamp(end - index);
      if (exit <= enter) continue;
      if (!list.length) list.push(mix(points[index], points[index + 1], enter));
      list.push(mix(points[index], points[index + 1], exit));
    }
    return list;
  };
  const stroke = (start, end, alpha) => {
    const list = section(start, end);
    if (list.length < 2) return;
    trace(context, list, false);
    context.strokeStyle = rgb([255, 112, 58], alpha);
    context.lineWidth = 2.6;
    context.stroke();
  };
  stroke(0, done, 1);
  if (moving && leave === 0 && to > from) {
    const tail = 2.6 * BENDS;
    const head = from + (to - from + tail) * ((time / 1700) % 1);
    for (let step = 0; step < 6; step += 1) {
      const start = head - tail + step * tail / 6;
      stroke(Math.max(from, start), Math.min(to, start + tail / 6), (step + 1) / 6);
    }
  }

  CAMPS.slice(0, -1).forEach((camp, index) => {
    const [x, y, zoom] = points[camp];
    const size = 7.5 * Math.min(1.5, Math.max(0.75, zoom));
    const passed = camp <= done;
    if (moving && index === reached && leave === 0) {
      const pulse = (time / 1900) % 1;
      context.beginPath();
      context.ellipse(x, y, 34 * pulse, 17 * pulse, 0, 0, Math.PI * 2);
      context.strokeStyle = rgb([255, 150, 104], 1 - pulse);
      context.lineWidth = 1.6;
      context.stroke();
    }
    // Duraklar uygulamadaki kilometre taşlarıyla aynı eşkenar dörtgendir.
    trace(context, [[x, y - size], [x + size, y], [x, y + size], [x - size, y]], true);
    context.fillStyle = passed ? rgb([255, 112, 58]) : rgb([20, 45, 110]);
    context.fill();
    context.strokeStyle = passed ? rgb([255, 222, 208]) : rgb([206, 222, 255]);
    context.lineWidth = 1.8;
    context.stroke();
  });
}

function drawNeedle(context, project, { time, intro, leave, moving }) {
  const [x, y, zoom] = project(SUMMIT);
  const size = 40 * Math.min(1.35, Math.max(0.7, zoom)) * (1 + leave * 2.2);
  // Yol sürerken iğne arar; uygulama hazır olduğunda kuzeye kilitlenir.
  const search = moving ? (Math.sin(time / 700) * 0.16 + Math.sin(time / 1130) * 0.1) * (1 - leave) : 0;
  context.save();
  context.translate(x, y - size * 1.12);
  context.rotate(search + (1 - easeInOut(clamp(intro))) * -2.4 * (1 - easeInOut(clamp(leave * 2))));
  trace(context, [[0, -size], [size * 0.3, 0], [-size * 0.3, 0]], true);
  context.fillStyle = rgb([255, 122, 77]);
  context.fill();
  trace(context, [[0, size], [size * 0.3, 0], [-size * 0.3, 0]], true);
  context.fillStyle = rgb([255, 255, 255]);
  context.fill();
  context.beginPath();
  context.arc(0, 0, size * 0.1, 0, Math.PI * 2);
  context.fillStyle = rgb([13, 31, 76]);
  context.fill();
  context.restore();
}

/**
 * Tek kare çizer. `time` ekranın açılışından bu yana geçen süre, `leave` ise
 * uygulama göründüğünde 0'dan 1'e giden çıkış oranıdır. `moving` kapalıyken
 * (hareketi azalt, hata) tamamlanmış arazinin durağan hali çizilir.
 */
export function drawTerrain(context, { width, height, time, reached, leave = 0, moving = true }) {
  const intro = moving ? clamp(time / INTRO_MS) : 1;
  const project = camera({ width, height, intro, leave, time: moving ? time : 0 });
  const shade = easeInOut(clamp((intro - 0.12) / 0.88));
  context.clearRect(0, 0, width, height);
  rings.forEach((ring, index) => {
    // Işık yamacın dibinden zirveye doğru halkaları sırayla yakar.
    const wave = (((time - 900) / 3400 - index * 0.033) % 1 + 1) % 1;
    const glow = moving && time > 900 ? clamp(1 - Math.abs(wave - 0.1) / 0.1) * 0.9 : 0;
    drawRing(context, project, ring, { glow, shade });
  });
  drawRoute(context, project, { reached, time, leave, moving });
  drawNeedle(context, project, { time, intro, leave, moving });
}
