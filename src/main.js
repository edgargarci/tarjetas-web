import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { OBB } from 'three/examples/jsm/math/OBB.js';

// Ajustes de aspecto. Cambia estos valores para acercarte al render de Cycles.
const AJUSTES = {
  exposicion: 0.85,
  // Factor que convierte la radiancia de las luces de área de Blender (W / (área·π)) a three.js.
  // 0.45 se ajustó a ojo comparando con el render de Cycles.
  factorLuces: 0.45,
  // 'entorno' = luces de área horneadas en el mapa de entorno (rápido); 'reales' = RectAreaLight.
  lucesArea: 'entorno',
  // Intensidad del entorno (reflejos en el barniz y el chip). En Blender el World tiene 0.35.
  entorno: 0.25,
  sombras: true,
  // Brillo de las tarjetas. Más especular o barniz = más reflejo blanco encima de los colores.
  tarjetas: { especular: 0.35, barniz: 0.1, rugosidadBarniz: 0.25 },
  // Enfoque de las imágenes de las tarjetas (0 = desactivado, 0.3–0.6 = sutil).
  nitidez: 0.45,
};

const canvas = document.getElementById('escena');
const carga = document.getElementById('carga');
const progreso = document.getElementById('progreso');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
// Blender usa AgX con el look "Medium High Contrast", que three.js no tiene.
// Neutral conserva mejor la saturación y se parece más al render de Cycles que el AgX de three.js.
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = AJUSTES.exposicion;
renderer.shadowMap.enabled = AJUSTES.sombras;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = AJUSTES.entorno;

RectAreaLightUniformsLib.init();

// Cámara provisional hasta que cargue la del GLB.
let camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.5, 2000);
let datos = null;
let mixer = null;
let duracion = 30;
let tiempo = 0;
let pausado = false;

// Rutas relativas a donde esté publicada la página (Vercel en / o GitHub Pages en /tarjetas-web/).
const BASE = import.meta.env.BASE_URL;
const draco = new DRACOLoader().setDecoderPath(`${BASE}draco/`);
const loader = new GLTFLoader().setDRACOLoader(draco);

const [gltf, json] = await Promise.all([
  loader.loadAsync(`${BASE}models/escena.glb`, (e) => {
    // Algunos servidores (p. ej. Vercel con compresión) no envían el tamaño total.
    progreso.textContent = e.total
      ? `${Math.round((e.loaded / e.total) * 100)}%`
      : `${(e.loaded / 1e6).toFixed(1)} MB`;
  }),
  fetch(`${BASE}models/escena.json`).then((r) => r.json()),
]);
datos = json;

scene.add(gltf.scene);

// Fondo: el color claro del degradado del World de Blender.
const [, colorCielo] = datos.world.ramp[1];
scene.background = new THREE.Color().setRGB(...colorCielo, THREE.LinearSRGBColorSpace);

// Las imágenes de las tarjetas miden ~600 px y en primer plano se ven suaves.
// Se duplican de tamaño con suavizado de calidad y se les aplica un enfoque (máscara de enfoque 3×3).
function enfocarTextura(tex) {
  const img = tex.image;
  if (!img || img.width > 1200 || AJUSTES.nitidez <= 0) return;
  const w = img.width * 2;
  const h = img.height * 2;
  const lienzo = document.createElement('canvas');
  lienzo.width = w;
  lienzo.height = h;
  const ctx = lienzo.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const datosImg = ctx.getImageData(0, 0, w, h);
  const src = datosImg.data;
  const out = new Uint8ClampedArray(src);
  const a = AJUSTES.nitidez;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = src[i + c];
        const vecinos = src[i - 4 + c] + src[i + 4 + c] + src[i - w * 4 + c] + src[i + w * 4 + c];
        out[i + c] = v * (1 + 4 * a) - a * vecinos;
      }
    }
  }
  datosImg.data.set(out);
  ctx.putImageData(datosImg, 0, 0);
  tex.image = lienzo;
  tex.needsUpdate = true;
}

// Materiales y sombras.
const anisotropia = renderer.capabilities.getMaxAnisotropy();
const texturasEnfocadas = new Set();
gltf.scene.traverse((obj) => {
  if (!obj.isMesh) return;
  obj.castShadow = AJUSTES.sombras;
  obj.receiveShadow = AJUSTES.sombras;
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  for (const m of mats) {
    if (m.map) {
      m.map.anisotropy = anisotropia;
      if (/^Tarjeta/.test(obj.name) && !texturasEnfocadas.has(m.map)) {
        texturasEnfocadas.add(m.map);
        enfocarTextura(m.map);
      }
    }
    // Tarjetas y calcomanías: el reflejo del entorno las dejaba blanquecinas.
    // Menos reflejo especular y barniz más tenue: colores sólidos con un brillo suave.
    if (m.isMeshPhysicalMaterial && /^(Tarjeta|Calco)/.test(obj.name)) {
      m.specularIntensity = AJUSTES.tarjetas.especular;
      m.clearcoat = AJUSTES.tarjetas.barniz;
      m.clearcoatRoughness = AJUSTES.tarjetas.rugosidadBarniz;
    }
  }
});
// El ciclorama es enorme y solo recibe luz: que no proyecte sombras.
const ciclorama = gltf.scene.getObjectByName('Ciclorama');
if (ciclorama) ciclorama.castShadow = false;

// Luces de área de Blender.
// Por defecto se "hornean" en el mapa de entorno: cada luz se vuelve un panel luminoso
// alrededor de las tarjetas, con el mismo tamaño aparente, y el entorno se calcula una
// sola vez. Las RectAreaLight reales cuestan mucho por píxel (en una GPU integrada bajaban
// la escena de 60 a 24 FPS). Con ?luces=reales en la URL se usan las RectAreaLight.
const lucesReales = AJUSTES.lucesArea === 'reales' || new URLSearchParams(location.search).get('luces') === 'reales';
if (lucesReales) {
  for (const l of datos.lights) {
    const area = l.width * l.height;
    const radiancia = l.watts / (area * Math.PI);
    const luz = new THREE.RectAreaLight(
      new THREE.Color().setRGB(...l.color, THREE.LinearSRGBColorSpace),
      radiancia * AJUSTES.factorLuces,
      l.width,
      l.height,
    );
    luz.name = l.name;
    luz.position.fromArray(l.position);
    luz.up.fromArray(l.up);
    luz.lookAt(new THREE.Vector3().fromArray(l.target));
    scene.add(luz);
  }
} else {
  // Centro de las tarjetas: desde ahí se "fotografía" el entorno.
  const caja = new THREE.Box3();
  gltf.scene.traverse((o) => { if (o.isMesh && /^Tarjeta/.test(o.name)) caja.expandByObject(o); });
  const centro = caja.isEmpty() ? new THREE.Vector3(0, 6, 0) : caja.getCenter(new THREE.Vector3());

  const entornoEscena = new RoomEnvironment();
  const RADIO = 10; // dentro de la habitación de RoomEnvironment
  for (const l of datos.lights) {
    const pos = new THREE.Vector3().fromArray(l.position);
    const dir = pos.clone().sub(centro);
    const dist = dir.length();
    const k = Math.min(1, RADIO / dist); // se acerca el panel conservando su tamaño aparente
    const radiancia = (l.watts / (l.width * l.height * Math.PI)) * AJUSTES.factorLuces;
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(l.width * k, l.height * k),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(...l.color, THREE.LinearSRGBColorSpace)
          .multiplyScalar(radiancia / AJUSTES.entorno),
        side: THREE.DoubleSide,
      }),
    );
    panel.position.copy(dir.multiplyScalar(k));
    panel.up.fromArray(l.up);
    // El panel mira hacia donde apuntaba la luz, desplazado igual que su posición.
    panel.lookAt(new THREE.Vector3().fromArray(l.target).sub(centro).multiplyScalar(k));
    entornoEscena.add(panel);
  }
  scene.environment = pmrem.fromScene(entornoEscena, 0.04).texture;
}

// Una luz direccional suave desde la posición del Key para dar sombras de contacto.
const key = datos.lights.find((l) => l.name === 'Key_Softbox');
if (key && AJUSTES.sombras) {
  const sol = new THREE.DirectionalLight(0xffffff, 0.6);
  sol.position.fromArray(key.position);
  sol.target.position.set(0, 6, 0);
  sol.castShadow = true;
  sol.shadow.mapSize.set(2048, 2048);
  sol.shadow.radius = 6;
  sol.shadow.bias = -0.0005;
  const s = sol.shadow.camera;
  s.left = -40; s.right = 40; s.top = 40; s.bottom = -40; s.near = 1; s.far = 200;
  scene.add(sol, sol.target);
}

// Cámara animada exportada desde Blender.
const camGltf = gltf.cameras.find((c) => c.name === datos.camera || c.parent?.name === datos.camera);
if (camGltf) camera = camGltf;

// Animaciones: todas las pistas se reproducen juntas y en bucle.
mixer = new THREE.AnimationMixer(gltf.scene);
for (const clip of gltf.animations) {
  mixer.clipAction(clip).play();
  duracion = Math.max(duracion, clip.duration);
}

// El zoom (lente) animado no viaja en glTF: se aplica por fotograma desde escena.json.
const sensorAncho = datos.sensorWidth;
const aspectoRender = datos.resolution[0] / datos.resolution[1];
function aplicarLente(t) {
  const n = datos.lens.length;
  const f = THREE.MathUtils.clamp(t * datos.fps - 1, 0, n - 1);
  const i = Math.floor(f);
  const lente = THREE.MathUtils.lerp(datos.lens[i], datos.lens[Math.min(i + 1, n - 1)], f - i);
  const aspecto = canvas.clientWidth / canvas.clientHeight;
  // Ajuste horizontal como el "Sensor Fit: Auto" de Blender, sin recortar el encuadre 16:9.
  const tanH = sensorAncho / 2 / lente;
  const tanV = tanH / Math.min(aspecto, aspectoRender);
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanV));
  camera.aspect = aspecto;
  camera.updateProjectionMatrix();
}

function redimensionar() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', redimensionar);
redimensionar();

// ---------------------------------------------------------------------------
// Modo explorar (efecto flipper)
// La animación se pausa sola cuando las tarjetas forman el abanico. Al hacer clic en una,
// esa pasa al frente y las que estaban delante de ella se van atrás, como un fichero giratorio.
// ---------------------------------------------------------------------------
const movimientoReducido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const botonVolver = document.getElementById('volver');
const flechas = document.getElementById('flechas');
const botonAnterior = document.getElementById('anterior');
const botonSiguiente = document.getElementById('siguiente');
const pista = document.getElementById('pista');
const etiqueta = document.getElementById('etiqueta');

const TARJETAS = {
  Tarjeta_Bsmart: 'B·smart',
  Tarjeta_Oro: 'Oro',
  Tarjeta_Clasica: 'Clásica',
  Tarjeta: 'Joy',
};
const tarjetas = Object.keys(TARJETAS)
  .map((n) => gltf.scene.getObjectByName(n))
  .filter(Boolean);

// Fotograma de Blender en que el abanico ya está formado (entre el ~290 y el ~377).
const T_PAUSA = 300 / datos.fps;
const DURACION_FLIP = 0.8; // segundos de cada giro del fichero (antes 1.6)

let explorando = false; // true cuando la animación terminó y las tarjetas quedan en el abanico
let acercada = false; // true si la cámara está encuadrando la tarjeta del frente
let inicio = null; // pose de la cámara al pausar ("centro")
let vuelo = null; // transición de cámara en curso
let flip = null; // giro del fichero en curso
let relojFlotar = 0;

let huecos = []; // poses del abanico, de atrás (0) hacia delante (N-1)
const huecoDe = new Map(); // tarjeta -> índice de hueco
const huecoOriginal = new Map();

const suavizar = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const tramo = (e, a, b) => suavizar(THREE.MathUtils.clamp((e - a) / (b - a), 0, 1));

const poseCamara = () => ({
  pos: camera.position.clone(),
  quat: camera.quaternion.clone(),
  fov: camera.fov,
});

function volarA(destino, duracionSeg = 1.2, alTerminar) {
  vuelo = {
    desde: poseCamara(),
    hacia: destino,
    t: 0,
    dur: movimientoReducido ? 0.01 : duracionSeg,
    alTerminar,
  };
}

function actualizarVuelo(dt) {
  if (!vuelo) return;
  vuelo.t = Math.min(1, vuelo.t + dt / vuelo.dur);
  const k = suavizar(vuelo.t);
  camera.position.lerpVectors(vuelo.desde.pos, vuelo.hacia.pos, k);
  camera.quaternion.slerpQuaternions(vuelo.desde.quat, vuelo.hacia.quat, k);
  camera.fov = THREE.MathUtils.lerp(vuelo.desde.fov, vuelo.hacia.fov, k);
  camera.updateProjectionMatrix();
  if (vuelo.t >= 1) {
    const fin = vuelo.alTerminar;
    vuelo = null;
    fin?.();
  }
}

// Ejes de una tarjeta para una orientación dada: el más fino es la normal; el más largo, el ancho.
function ejesDe(tarjeta, q) {
  tarjeta.geometry.computeBoundingBox();
  const tam = tarjeta.geometry.boundingBox.getSize(new THREE.Vector3()).multiply(tarjeta.scale);
  const ejes = [
    { v: new THREE.Vector3(1, 0, 0), l: tam.x },
    { v: new THREE.Vector3(0, 1, 0), l: tam.y },
    { v: new THREE.Vector3(0, 0, 1), l: tam.z },
  ].sort((a, b) => a.l - b.l);
  const arriba = ejes[1].v.clone().applyQuaternion(q);
  if (arriba.y < 0) arriba.negate();
  return {
    normal: ejes[0].v.clone().applyQuaternion(q),
    arriba,
    lado: ejes[2].v.clone().applyQuaternion(q),
    alto: ejes[1].l,
    ancho: ejes[2].l,
  };
}

// --- Huecos del abanico -----------------------------------------------------
function capturarHuecos() {
  const adelante = camera.getWorldDirection(new THREE.Vector3());
  const profundidad = (t) => t.getWorldPosition(new THREE.Vector3()).sub(camera.position).dot(adelante);
  const ordenadas = [...tarjetas].sort((a, b) => profundidad(b) - profundidad(a)); // lejos -> cerca
  huecos = ordenadas.map((t) => ({ pos: t.position.clone(), quat: t.quaternion.clone() }));
  huecoDe.clear();
  ordenadas.forEach((t, i) => huecoDe.set(t, i));
  if (huecoOriginal.size === 0) ordenadas.forEach((t, i) => huecoOriginal.set(t, i));
}

const frente = () => huecos.length - 1;
const tarjetaEn = (i) => tarjetas.find((t) => huecoDe.get(t) === i);
const ordenAlterado = () => tarjetas.some((t) => huecoDe.get(t) !== huecoOriginal.get(t));

// --- Giro del fichero ---------------------------------------------------------
// Todas las tarjetas se desplazan m huecos (m > 0 hacia delante, m < 0 hacia atrás).
// Las que se salen por un extremo suben por encima del abanico, pasan por arriba
// y bajan en el otro extremo; las demás se deslizan a su nuevo hueco.
function girar(m, alTerminar) {
  const n = huecos.length;
  if (m % n === 0) return alTerminar?.();
  const movs = new Map();
  for (const t of tarjetas) {
    const a = huecoDe.get(t);
    const b = (((a + m) % n) + n) % n;
    const ejesA = ejesDe(t, huecos[a].quat);
    const ejesB = ejesDe(t, huecos[b].quat);
    movs.set(t, { a, b, envuelve: a + m >= n || a + m < 0, ejesA, ejesB, alto: ejesA.alto });
  }
  flip = { t: 0, movs, alTerminar };
}

// Trae al frente la tarjeta elegida: las que estaban delante de ella pasan atrás.
function iniciarFlip(elegida, alTerminar) {
  girar(frente() - huecoDe.get(elegida), alTerminar);
}

function poseEnFlip(t, mov, e) {
  const A = huecos[mov.a];
  const B = huecos[mov.b];
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  if (!mov.envuelve) {
    // Avanza hacia delante mientras las de delante están arriba.
    const k = tramo(e, 0.28, 0.62);
    pos.lerpVectors(A.pos, B.pos, k);
    quat.slerpQuaternions(A.quat, B.quat, k);
    return { pos, quat };
  }
  // Sube en su plano, viaja por encima hacia atrás y baja en su nuevo hueco.
  const sube = tramo(e, 0, 0.32);
  const viaja = tramo(e, 0.3, 0.7);
  const baja = tramo(e, 0.68, 1);
  const altura = mov.alto * 1.25 + 0.8;
  const arriba = mov.ejesA.arriba.clone().lerp(mov.ejesB.arriba, viaja).normalize();
  pos.lerpVectors(A.pos, B.pos, viaja).addScaledVector(arriba, altura * (sube - baja));
  quat.slerpQuaternions(A.quat, B.quat, viaja);
  // Efecto de hoja que se voltea: se inclina hacia atrás mientras pasa por arriba.
  const lado = mov.ejesA.lado.clone().lerp(mov.ejesB.lado, viaja).normalize();
  const giro = new THREE.Quaternion().setFromAxisAngle(lado, -0.55 * Math.sin(Math.PI * viaja));
  quat.premultiply(giro);
  return { pos, quat };
}

function actualizarFlip(dt) {
  if (!flip) return;
  flip.t = Math.min(1, flip.t + (movimientoReducido ? 1 : dt / DURACION_FLIP));
  if (flip.t >= 1) {
    for (const [t, mov] of flip.movs) huecoDe.set(t, mov.b);
    const fin = flip.alTerminar;
    flip = null;
    fin?.();
  }
}

// Pose de cada tarjeta: su hueco (o su camino si está girando) más una flotación suave.
// Durante un giro todas las tarjetas flotan en sincronía (sin desfase entre ellas),
// así su separación es exactamente la del camino sin choques. En reposo, cada una a su ritmo.
let sincronia = 0;
function colocarTarjetas(dt) {
  relojFlotar += dt;
  sincronia = THREE.MathUtils.clamp(sincronia + (flip ? dt : -dt) / 0.12, 0, 1);
  tarjetas.forEach((t, i) => {
    const mov = flip?.movs.get(t);
    const pose = mov ? poseEnFlip(t, mov, flip.t) : huecos[huecoDe.get(t)];
    t.position.copy(pose.pos);
    t.quaternion.copy(pose.quat);
    if (movimientoReducido) return;
    const fase = relojFlotar * 1.6 + i * 0.9 * (1 - sincronia);
    t.position.y += Math.sin(fase) * 0.2;
    const b = 1 - sincronia; // el balanceo (giro sobre su eje) se apaga durante el giro
    const balanceo = new THREE.Euler(Math.sin(fase * 0.8) * 0.015 * b, Math.sin(fase * 0.6 + 1) * 0.015 * b, Math.sin(fase * 0.7 + 2) * 0.01 * b);
    t.quaternion.multiply(new THREE.Quaternion().setFromEuler(balanceo));
  });
}

// --- Cámara --------------------------------------------------------------------
// Encuadre de frente a la tarjeta que ocupa (u ocupará) el hueco delantero.
function poseFrente(tarjeta) {
  const h = huecos[frente()];
  const padre = tarjeta.parent;
  padre.updateWorldMatrix(true, false);
  const m = new THREE.Matrix4().compose(h.pos, h.quat, tarjeta.scale).premultiply(padre.matrixWorld);
  tarjeta.geometry.computeBoundingBox();
  const centro = tarjeta.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(m);
  const qMundo = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(m));
  const ejes = ejesDe(tarjeta, qMundo);
  const { normal, arriba, ancho, alto } = ejes;
  if (normal.dot(inicio.pos.clone().sub(centro)) < 0) normal.negate();

  const fov = 30;
  const aspecto = canvas.clientWidth / canvas.clientHeight;
  const tanV = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const tanH = tanV * aspecto;
  const margen = aspecto < 1 ? 1.15 : 1.5;
  const dist = Math.max(ancho / 2 / tanH, alto / 2 / tanV) * margen;
  const pos = centro.clone().addScaledVector(normal, dist);
  const mira = new THREE.Matrix4().lookAt(pos, centro, arriba);
  return { pos, quat: new THREE.Quaternion().setFromRotationMatrix(mira), fov };
}

// --- Acciones -------------------------------------------------------------------
const ocupado = () => !!vuelo || !!flip;

function actualizarTextos() {
  const delante = tarjetaEn(frente());
  botonVolver.hidden = !acercada;
  pista.textContent = acercada
    ? `${TARJETAS[delante.name]} · haz clic en otra tarjeta o vuelve al centro`
    : 'Usa las flechas o haz clic en una tarjeta para traerla al frente';
}

function elegir(tarjeta) {
  if (!explorando || ocupado() || !tarjeta) return;
  const yaDelante = huecoDe.get(tarjeta) === frente();
  if (yaDelante && acercada) return;
  acercada = true;
  actualizarTextos();
  pista.textContent = `${TARJETAS[tarjeta.name]} · haz clic en otra tarjeta o vuelve al centro`;
  volarA(poseFrente(tarjeta), yaDelante ? 0.6 : DURACION_FLIP);
  if (!yaDelante) iniciarFlip(tarjeta, actualizarTextos);
}

// Flechas: siguiente = la tarjeta de detrás pasa al frente y la del frente se va al fondo;
// anterior = la del fondo vuelve al frente por encima. Si la cámara está cerca, sigue a la nueva.
function pasar(direccion) {
  if (!explorando || ocupado()) return;
  const nueva = direccion > 0 ? tarjetaEn(frente() - 1) : tarjetaEn(0);
  if (acercada) volarA(poseFrente(nueva), DURACION_FLIP);
  girar(direccion > 0 ? 1 : -1, actualizarTextos);
  if (acercada) pista.textContent = `${TARJETAS[nueva.name]} · haz clic en otra tarjeta o vuelve al centro`;
}

function volverAlCentro(alTerminar) {
  if (!inicio) return alTerminar?.();
  acercada = false;
  actualizarTextos();
  volarA(inicio, 1.0, alTerminar);
}

function entrarExplorar() {
  explorando = true;
  acercada = false;
  inicio = poseCamara();
  capturarHuecos();
  pista.hidden = false;
  flechas.hidden = false;
  actualizarTextos();
}

// Mientras las tarjetas giran o la cámara vuela, los controles no responden:
// se muestran atenuados y desactivados para que no parezca que fallan.
let controlesOcupados = false;
function actualizarControles() {
  const ahora = ocupado();
  if (ahora === controlesOcupados) return;
  controlesOcupados = ahora;
  for (const b of [botonAnterior, botonSiguiente, botonVolver]) b.disabled = ahora;
}

botonVolver.addEventListener('click', () => !ocupado() && volverAlCentro());
window.addEventListener('keydown', (e) => {
  if (!explorando || ocupado()) return;
  if (e.key === 'Escape' && acercada) volverAlCentro();
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') pasar(1);
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') pasar(-1);
});
botonSiguiente.addEventListener('click', () => pasar(1));
botonAnterior.addEventListener('click', () => pasar(-1));

// --- Puntero ------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const puntero = new THREE.Vector2();

function tarjetaBajo(e) {
  const r = canvas.getBoundingClientRect();
  puntero.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(puntero, camera);
  const golpe = raycaster.intersectObjects(tarjetas, true)[0];
  let o = golpe?.object;
  while (o && !TARJETAS[o.name]) o = o.parent;
  return o ?? null;
}

canvas.addEventListener('pointermove', (e) => {
  if (!explorando || ocupado()) return;
  const t = tarjetaBajo(e);
  const util = t && !(acercada && huecoDe.get(t) === frente());
  canvas.style.cursor = util ? 'pointer' : '';
  etiqueta.hidden = !util;
  if (util) {
    etiqueta.textContent = TARJETAS[t.name];
    etiqueta.style.left = `${e.clientX}px`;
    etiqueta.style.top = `${e.clientY}px`;
  }
});

let abajo = null;
canvas.addEventListener('pointerdown', (e) => { abajo = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener('pointerup', (e) => {
  if (!explorando || ocupado() || !abajo) return;
  const movido = Math.hypot(e.clientX - abajo.x, e.clientY - abajo.y) > 6;
  abajo = null;
  if (movido) return;
  const t = tarjetaBajo(e);
  if (t) {
    etiqueta.hidden = true;
    elegir(t);
  }
});

// --- Bucle ----------------------------------------------------------------------------
// Con ?depurar en la URL se cuentan los choques reales entre tarjetas (window.escena.choques()).
const depurar = new URLSearchParams(location.search).has('depurar');
let choquesVistos = 0;
function contarChoques() {
  const obbs = tarjetas.map((t) => {
    t.geometry.computeBoundingBox();
    return new OBB().fromBox3(t.geometry.boundingBox).applyMatrix4(t.matrixWorld);
  });
  for (let i = 0; i < obbs.length; i++)
    for (let j = i + 1; j < obbs.length; j++) if (obbs[i].intersectsOBB(obbs[j])) choquesVistos++;
}

function irA(t) {
  tiempo = t;
  mixer.setTime(tiempo);
  aplicarLente(tiempo);
}

if (movimientoReducido) {
  // Sin animación: se empieza directamente con el abanico formado.
  irA(T_PAUSA);
  scene.updateMatrixWorld();
  entrarExplorar();
}

const reloj = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(reloj.getDelta(), 0.1);
  if (!explorando) {
    const antes = tiempo;
    let ahora = tiempo + dt;
    if (antes < T_PAUSA && ahora >= T_PAUSA) {
      // El abanico ya está formado: pausa automática.
      irA(T_PAUSA);
      scene.updateMatrixWorld();
      entrarExplorar();
    } else {
      irA(Math.min(ahora, T_PAUSA));
    }
  } else {
    actualizarFlip(dt);
    colocarTarjetas(dt);
    actualizarVuelo(dt);
    actualizarControles();
    if (depurar) {
      scene.updateMatrixWorld();
      contarChoques();
    }
  }
  renderer.render(scene, camera);
});

carga.classList.add('oculto');

// Acceso para depurar desde la consola del navegador.
window.escena = {
  scene, camera, renderer, AJUSTES, tarjetas,
  irA,
  elegir: (nombre) => elegir(tarjetas.find((t) => t.name === nombre)),
  pasar,
  volverAlCentro: () => volverAlCentro(),
  ocupado,
  explorando: () => explorando,
  orden: () => huecos.map((_, i) => tarjetaEn(i)?.name),
  choques: () => choquesVistos,
  // Recorre un giro de m huecos en pasos finos (sin flotación) y lista los contactos.
  simularGiro(m, pasos = 400) {
    const n = huecos.length;
    const movs = new Map();
    for (const t of tarjetas) {
      const a = huecoDe.get(t);
      const b = (((a + m) % n) + n) % n;
      movs.set(t, { a, b, envuelve: a + m >= n || a + m < 0, ejesA: ejesDe(t, huecos[a].quat), ejesB: ejesDe(t, huecos[b].quat), alto: ejesDe(t, huecos[a].quat).alto });
    }
    const guardado = tarjetas.map((t) => [t.position.clone(), t.quaternion.clone()]);
    const contactos = [];
    for (let k = 0; k <= pasos; k++) {
      const e = k / pasos;
      for (const t of tarjetas) { const p = poseEnFlip(t, movs.get(t), e); t.position.copy(p.pos); t.quaternion.copy(p.quat); t.updateMatrixWorld(true); }
      const obbs = tarjetas.map((t) => { t.geometry.computeBoundingBox(); return new OBB().fromBox3(t.geometry.boundingBox).applyMatrix4(t.matrixWorld); });
      for (let i = 0; i < obbs.length; i++) for (let j = i + 1; j < obbs.length; j++)
        if (obbs[i].intersectsOBB(obbs[j])) contactos.push([+e.toFixed(3), tarjetas[i].name, tarjetas[j].name]);
    }
    tarjetas.forEach((t, i) => { t.position.copy(guardado[i][0]); t.quaternion.copy(guardado[i][1]); });
    return contactos;
  },
};
