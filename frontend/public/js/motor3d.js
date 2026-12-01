import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export const MOTOR_PARTS = {
  all: {
    label: "Keseluruhan",
    title: "Motor Listrik Industri",
    desc: "Tampilan menyeluruh motor induksi 3-fasa di atas platform uji. Pilih bagian pada tab di atas atau klik pin pada model 3D.",
    camPos: [5.5, 3.1, 6.4],
    target: [0, -0.1, 0],
  },
  stator: {
    label: "Stator & Sirip",
    title: "Stator & Sirip Pendingin",
    desc: "Bodi silinder besi cor dengan sirip pendingin untuk pelepasan panas stator. Dipantau oleh sensor suhu.",
    camPos: [-1.9, 1.5, 2.9],
    target: [0, 0.1, 0],
    pinPos: [0.0, 0.78, 0.35],
  },
  shaft: {
    label: "Poros & Bearing",
    title: "Poros Logam & Bearing Drive-End",
    desc: "Poros penggerak utama dan bearing depan. Anomali pada bearing terdeteksi melalui peningkatan vibrasi RMS dan noise.",
    camPos: [2.9, 1.0, 2.2],
    target: [1.2, 0.0, 0],
    pinPos: [1.35, 0.12, 0.0],
  },
  terminal: {
    label: "Terminal Box",
    title: "Terminal Box Daya",
    desc: "Kotak sambungan kabel daya 3-fasa di bagian atas bodi motor yang terhubung ke panel kontrol.",
    camPos: [1.6, 2.4, 2.2],
    target: [0.1, 0.95, 0],
    pinPos: [0.1, 1.15, 0.0],
  },
  sensor: {
    label: "Sensor Vibrasi",
    title: "Modul Sensor IoT (Vibrasi & Suhu)",
    desc: "Sensor 3-axis speed, displacement, noise, dan temperatur yang mengirim telemetry via MQTT.",
    camPos: [1.5, 0.8, 2.3],
    target: [0.42, 0.15, 0.8],
    pinPos: [0.42, 0.34, 0.84],
  },
  base: {
    label: "Base Mount",
    title: "Kaki Dudukan & Plinth Beton",
    desc: "Struktur penopang mekanis motor di atas plinth beton untuk menjaga keselarasan poros dan meredam getaran.",
    camPos: [2.4, 0.7, 3.0],
    target: [0.0, -0.85, 0],
    pinPos: [0.0, -0.88, 0.75],
  },
};

function createProceduralMotor() {
  const group = new THREE.Group();

  const blueBodyMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.4,
    metalness: 0.38,
  });

  const darkBlueMat = new THREE.MeshStandardMaterial({
    color: 0x1e3a8a,
    roughness: 0.48,
    metalness: 0.42,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.24,
    metalness: 0.86,
  });

  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.55,
    metalness: 0.6,
  });

  const sensorMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.38,
    metalness: 0.52,
  });

  // Main cylindrical stator body
  const bodyMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.75, 0.75, 1.75, 36),
    blueBodyMat
  );
  bodyMesh.rotation.z = Math.PI / 2;
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Cooling fins
  const finCount = 24;
  const finGeo = new THREE.BoxGeometry(1.58, 0.04, 0.1);
  for (let i = 0; i < finCount; i++) {
    const angle = (i / finCount) * Math.PI * 2;
    if (Math.abs(Math.sin(angle)) > 0.92 && Math.cos(angle) < 0.2) continue;
    const fin = new THREE.Mesh(finGeo, blueBodyMat);
    const radius = 0.77;
    fin.position.set(0, Math.cos(angle) * radius, Math.sin(angle) * radius);
    fin.rotation.x = -angle;
    fin.castShadow = true;
    group.add(fin);
  }

  // Front end-cap
  const frontCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 0.76, 0.25, 36),
    darkBlueMat
  );
  frontCap.rotation.z = Math.PI / 2;
  frontCap.position.x = 0.98;
  frontCap.castShadow = true;
  group.add(frontCap);

  // Rear fan cover
  const rearCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.74, 0.72, 0.42, 36),
    darkBlueMat
  );
  rearCap.rotation.z = Math.PI / 2;
  rearCap.position.x = -1.05;
  rearCap.castShadow = true;
  group.add(rearCap);

  // Metallic drive shaft
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, 0.75, 24),
    steelMat
  );
  shaft.rotation.z = Math.PI / 2;
  shaft.position.x = 1.42;
  shaft.castShadow = true;
  group.add(shaft);

  // Shaft collar
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.08, 24),
    darkMetalMat
  );
  collar.rotation.z = Math.PI / 2;
  collar.position.x = 1.13;
  group.add(collar);

  // Terminal box
  const termBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.34, 0.52),
    blueBodyMat
  );
  termBox.position.set(0.1, 0.9, 0);
  termBox.castShadow = true;
  group.add(termBox);

  const termLid = new THREE.Mesh(
    new THREE.BoxGeometry(0.58, 0.06, 0.55),
    darkBlueMat
  );
  termLid.position.set(0.1, 1.09, 0);
  group.add(termLid);

  // Mounting feet & steel base plate
  const footGeo = new THREE.BoxGeometry(1.4, 0.2, 0.26);
  const footLeft = new THREE.Mesh(footGeo, darkBlueMat);
  footLeft.position.set(0, -0.78, 0.56);
  footLeft.castShadow = true;
  group.add(footLeft);

  const footRight = new THREE.Mesh(footGeo, darkBlueMat);
  footRight.position.set(0, -0.78, -0.56);
  footRight.castShadow = true;
  group.add(footRight);

  const basePlate = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 0.14, 1.55),
    darkMetalMat
  );
  basePlate.position.set(0.05, -0.95, 0);
  basePlate.receiveShadow = true;
  basePlate.castShadow = true;
  group.add(basePlate);

  // Body-mounted IoT sensor
  const sensorHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.28, 0.12),
    sensorMat
  );
  sensorHousing.position.set(0.42, 0.12, 0.8);
  sensorHousing.castShadow = true;
  group.add(sensorHousing);

  const sensorCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 0.08, 16),
    steelMat
  );
  sensorCap.position.set(0.42, 0.28, 0.8);
  group.add(sensorCap);

  return group;
}

/**
 * Build an industrial workshop test-bench environment around the motor:
 * concrete floor, safety grid, raised plinth with hazard trim, control cabinet,
 * power conduit, and safety guardrail.
 */
function createWorkshopScene() {
  const env = new THREE.Group();

  const floorMat = new THREE.MeshStandardMaterial({
    color: 0xdbe3ec,
    roughness: 0.9,
    metalness: 0.05,
  });

  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.85,
    metalness: 0.1,
  });

  const hazardYellowMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.55,
    metalness: 0.2,
  });

  const cabinetMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.45,
    metalness: 0.35,
  });

  const steelPipeMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.4,
    metalness: 0.7,
  });

  // Main factory floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.32;
  floor.receiveShadow = true;
  env.add(floor);

  // Subtle industrial floor grid
  const grid = new THREE.GridHelper(28, 28, 0x94a3b8, 0xcbd5e1);
  grid.position.y = -1.31;
  grid.material.opacity = 0.45;
  grid.material.transparent = true;
  env.add(grid);

  // Raised concrete motor plinth / foundation pad
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.28, 2.3), concreteMat);
  plinth.position.set(0.15, -1.16, 0);
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  env.add(plinth);

  // Safety yellow perimeter trim around the plinth
  const trimFront = new THREE.Mesh(new THREE.BoxGeometry(3.26, 0.05, 0.06), hazardYellowMat);
  trimFront.position.set(0.15, -1.29, 1.15);
  env.add(trimFront);

  const trimBack = new THREE.Mesh(new THREE.BoxGeometry(3.26, 0.05, 0.06), hazardYellowMat);
  trimBack.position.set(0.15, -1.29, -1.15);
  env.add(trimBack);

  const trimLeft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 2.36), hazardYellowMat);
  trimLeft.position.set(-1.45, -1.29, 0);
  env.add(trimLeft);

  const trimRight = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 2.36), hazardYellowMat);
  trimRight.position.set(1.75, -1.29, 0);
  env.add(trimRight);

  // Rear safety guardrail posts & rails
  const postGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.0, 12);
  [-1.3, 0.15, 1.6].forEach((xPos) => {
    const post = new THREE.Mesh(postGeo, hazardYellowMat);
    post.position.set(xPos, -0.55, -1.05);
    post.castShadow = true;
    env.add(post);
  });

  const railTop = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.95, 12), hazardYellowMat);
  railTop.rotation.z = Math.PI / 2;
  railTop.position.set(0.15, -0.08, -1.05);
  railTop.castShadow = true;
  env.add(railTop);

  const railMid = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.95, 12), hazardYellowMat);
  railMid.rotation.z = Math.PI / 2;
  railMid.position.set(0.15, -0.5, -1.05);
  env.add(railMid);

  // Control & Data Logger Cabinet behind-left of motor
  const cabinet = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.65, 0.55), cabinetMat);
  cabinet.position.set(-2.3, -0.48, -0.8);
  cabinet.castShadow = true;
  cabinet.receiveShadow = true;
  env.add(cabinet);

  const cabinetStand = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.12, 0.45), steelPipeMat);
  cabinetStand.position.set(-2.3, -1.26, -0.8);
  env.add(cabinetStand);

  // Conduit pipe from cabinet to motor area
  const conduitH = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.85, 12), steelPipeMat);
  conduitH.rotation.z = Math.PI / 2;
  conduitH.position.set(-1.1, -0.98, -0.75);
  env.add(conduitH);

  // Background industrial structural pillars for depth
  const pillarGeo = new THREE.BoxGeometry(0.35, 5.5, 0.35);
  [
    [-5.5, 1.4, -4.5],
    [0.5, 1.4, -5.5],
    [6.0, 1.4, -4.2],
  ].forEach(([px, py, pz]) => {
    const pillar = new THREE.Mesh(pillarGeo, steelPipeMat);
    pillar.position.set(px, py, pz);
    pillar.receiveShadow = true;
    env.add(pillar);
  });

  return { env, floorMat, grid };
}

export function initMotor3D({ onPartSelect }) {
  const canvas = document.getElementById("motor-canvas");
  const loadingEl = document.getElementById("canvas-loading");
  const hotspotLayer = document.getElementById("hotspot-layer");
  const container = canvas.parentElement;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdbe4ef);
  scene.fog = new THREE.Fog(0xdbe4ef, 10, 26);

  const camera = new THREE.PerspectiveCamera(
    38,
    (container.clientWidth || 640) / (container.clientHeight || 460),
    0.1,
    100
  );
  camera.position.set(...MOTOR_PARTS.all.camPos);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(container.clientWidth || 640, container.clientHeight || 460);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // Natural workshop lighting
  const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x64748b, 1.2);
  hemiLight.position.set(0, 10, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
  dirLight.position.set(6, 9, 6);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1024, 1024);
  dirLight.shadow.camera.left = -5;
  dirLight.shadow.camera.right = 5;
  dirLight.shadow.camera.top = 5;
  dirLight.shadow.camera.bottom = -5;
  scene.add(dirLight);

  const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.55);
  fillLight.position.set(-5, 3, -4);
  scene.add(fillLight);

  const { env, floorMat, grid } = createWorkshopScene();
  scene.add(env);

  // Pulsing fault highlight zones for temperature (stator) & vibration (shaft + sensor)
  function createFaultMaterial() {
    return new THREE.MeshBasicMaterial({
      color: 0xdc2626,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
  }

  const statorFaultMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.86, 0.86, 1.78, 32),
    createFaultMaterial()
  );
  statorFaultMesh.rotation.z = Math.PI / 2;
  statorFaultMesh.visible = false;
  scene.add(statorFaultMesh);

  const shaftFaultMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.32, 0.72, 24),
    createFaultMaterial()
  );
  shaftFaultMesh.rotation.z = Math.PI / 2;
  shaftFaultMesh.position.set(1.26, 0, 0);
  shaftFaultMesh.visible = false;
  scene.add(shaftFaultMesh);

  const sensorFaultMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 20, 20),
    createFaultMaterial()
  );
  sensorFaultMesh.position.set(0.42, 0.16, 0.8);
  sensorFaultMesh.visible = false;
  scene.add(sensorFaultMesh);

  const faultState = {
    stator: "normal",
    shaft: "normal",
    sensor: "normal",
  };

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 1.8;
  controls.maxDistance = 12.5;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.75;

  controls.addEventListener("start", () => {
    controls.autoRotate = false;
  });

  // Load .glb with automatic fallback to procedural motor
  const loader = new GLTFLoader();
  loader.load(
    "/assets/models/motor.glb",
    (gltf) => {
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      model.scale.setScalar(2.6 / maxDim);
      box.setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      model.position.sub(center);
      scene.add(model);
      loadingEl.style.display = "none";
    },
    undefined,
    () => {
      scene.add(createProceduralMotor());
      loadingEl.style.display = "none";
    }
  );

  // Create clickable 2D-projected hotspot pins
  const hotspots = [];
  for (const [key, info] of Object.entries(MOTOR_PARTS)) {
    if (!info.pinPos) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hotspot-pin";
    btn.dataset.part = key;
    btn.innerHTML = `<span class="hotspot-dot"></span><span>${info.label}</span>`;
    btn.addEventListener("click", () => {
      focusPart(key);
      if (onPartSelect) onPartSelect(key);
    });
    hotspotLayer.appendChild(btn);
    hotspots.push({
      key,
      el: btn,
      vec: new THREE.Vector3(...info.pinPos),
    });
  }

  let transition = null;

  function focusPart(partKey) {
    const part = MOTOR_PARTS[partKey] || MOTOR_PARTS.all;
    controls.autoRotate = partKey === "all";
    transition = {
      startPos: camera.position.clone(),
      endPos: new THREE.Vector3(...part.camPos),
      startTarget: controls.target.clone(),
      endTarget: new THREE.Vector3(...part.target),
      progress: 0,
    };
    hotspots.forEach((h) => h.el.classList.toggle("active", h.key === partKey));
  }

  function zoomBy(factor) {
    controls.autoRotate = false;
    const offset = camera.position.clone().sub(controls.target);
    const dist = THREE.MathUtils.clamp(
      offset.length() * factor,
      controls.minDistance,
      controls.maxDistance
    );
    offset.setLength(dist);
    camera.position.copy(controls.target).add(offset);
  }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  function setFaultState({ vibrationStatus = "normal", temperatureStatus = "normal" }) {
    faultState.stator = temperatureStatus;
    faultState.shaft = vibrationStatus;
    faultState.sensor = vibrationStatus;

    const applyMesh = (mesh, st) => {
      if (st === "warning" || st === "critical") {
        mesh.visible = true;
        mesh.material.color.setHex(st === "critical" ? 0xdc2626 : 0xd97706);
      } else {
        mesh.visible = false;
      }
    };

    applyMesh(statorFaultMesh, temperatureStatus);
    applyMesh(shaftFaultMesh, vibrationStatus);
    applyMesh(sensorFaultMesh, vibrationStatus);

    hotspots.forEach((hs) => {
      hs.el.classList.remove("fault-warning", "fault-critical");
      const st = faultState[hs.key];
      if (st === "warning") hs.el.classList.add("fault-warning");
      else if (st === "critical") hs.el.classList.add("fault-critical");
    });
  }

  function setTheme(isDark) {
    const bgHex = isDark ? 0x18181b : 0xdbe4ef;
    scene.background = new THREE.Color(bgHex);
    scene.fog.color.setHex(bgHex);
    floorMat.color.setHex(isDark ? 0x27272a : 0xdbe3ec);
    grid.material.opacity = isDark ? 0.22 : 0.45;
  }

  window.addEventListener("resize", resize);

  const projVec = new THREE.Vector3();
  let animId = null;

  function animate() {
    if (document.hidden) {
      animId = null;
      return;
    }
    animId = requestAnimationFrame(animate);

    if (transition) {
      transition.progress = Math.min(transition.progress + 0.06, 1);
      const t = 1 - Math.pow(1 - transition.progress, 3);
      camera.position.lerpVectors(transition.startPos, transition.endPos, t);
      controls.target.lerpVectors(transition.startTarget, transition.endTarget, t);
      if (transition.progress >= 1) transition = null;
    }

    controls.update();

    // Animate pulsing fault zones
    const pulse = (Math.sin(performance.now() * 0.008) + 1) * 0.5; // 0..1
    const pulseScale = 1.0 + pulse * 0.07;
    const pulseOpacity = 0.16 + pulse * 0.36;

    [statorFaultMesh, shaftFaultMesh, sensorFaultMesh].forEach((m) => {
      if (m.visible) {
        m.scale.setScalar(pulseScale);
        m.material.opacity = pulseOpacity;
      }
    });

    renderer.render(scene, camera);

    const w = container.clientWidth;
    const h = container.clientHeight;
    for (const hs of hotspots) {
      projVec.copy(hs.vec).project(camera);
      if (projVec.z > 1) {
        hs.el.style.display = "none";
      } else {
        hs.el.style.display = "inline-flex";
        hs.el.style.left = `${(projVec.x * 0.5 + 0.5) * w}px`;
        hs.el.style.top = `${(-projVec.y * 0.5 + 0.5) * h}px`;
      }
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && animId === null) animate();
  });

  animate();

  return {
    focusPart,
    zoomIn: () => zoomBy(0.82),
    zoomOut: () => zoomBy(1.22),
    resetView: () => focusPart("all"),
    resize,
    setTheme,
    setFaultState,
  };
}
