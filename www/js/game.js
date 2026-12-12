/* Manual Drive — learn manual driving free-roaming Oldham and Castelia City.
   Three.js scene + Drivetrain physics. Fixed-timestep simulation (120 Hz)
   with render interpolation, suspension springs, weight transfer and
   speed-sensitive steering for smooth, weighty, realistic motion. */
(function () {
  'use strict';
  var clamp = function (v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  function decodeB64(b64, Type) {
    var bin = atob(b64), buf = new ArrayBuffer(bin.length), u8 = new Uint8Array(buf);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Type(buf);
  }

  // ---------- world constants ----------
  var WORLD = 2000;            // terrain tile size, metres (200 STL units)
  var RELIEF = 92;             // metres of height across the relief
  var GRID = window.TERRAIN_DATA.grid;
  // The TerraPrinter relief contains extreme building-extrusion spikes
  // (median height ~9% of range, a few points at 100%). Soft-compress the
  // top end and lightly smooth so the city keeps its detail without
  // needle peaks. Physics, mesh, routing and maps all share this array.
  var heights = (function processHeights() {
    var src = decodeB64(window.TERRAIN_DATA.heights, Uint16Array);
    var cur = new Uint16Array(src.length);
    for (var i = 0; i < src.length; i++) {
      var v = src[i];
      cur[i] = v > 14000 ? Math.round(14000 + (v - 14000) * 0.22) : v;
    }
    for (var pass = 0; pass < 2; pass++) {
      var out = new Uint16Array(cur.length);
      for (var y = 0; y < GRID; y++) {
        var y0 = Math.max(0, y - 1) * GRID, y1 = y * GRID, y2 = Math.min(GRID - 1, y + 1) * GRID;
        for (var x = 0; x < GRID; x++) {
          var x0 = Math.max(0, x - 1), x2 = Math.min(GRID - 1, x + 1);
          var avg = (cur[y0 + x0] + cur[y0 + x] + cur[y0 + x2] +
                     cur[y1 + x0] + cur[y1 + x] + cur[y1 + x2] +
                     cur[y2 + x0] + cur[y2 + x] + cur[y2 + x2]) / 9;
          out[y1 + x] = Math.round(cur[y1 + x] * 0.58 + avg * 0.42);
        }
      }
      cur = out;
    }
    return cur;
  })();

  // Shared city palette for the 3D terrain and both maps: asphalt/concrete
  // urban tones dominate, warm rooftops where the relief is rough
  // (built-up), green only in smooth park-like pockets, dark retaining
  // tones on steep slopes. t = normalised height, rough = local height range.
  var PAL = {
    asphalt: new THREE.Color(0x4b5058), concrete: new THREE.Color(0x767a7e),
    pale: new THREE.Color(0x8f918c), roof: new THREE.Color(0x8a7968),
    brick: new THREE.Color(0x7d665c), slate: new THREE.Color(0x5d6672),
    park: new THREE.Color(0x4e7a3d), steep: new THREE.Color(0x5c554e)
  };
  function hash2(x, y) {
    var n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function cityColor(t, slope, rough, gx, gy, tmp) {
    if (t < 0.12) tmp.copy(PAL.asphalt).lerp(PAL.concrete, t / 0.12);
    else tmp.copy(PAL.concrete).lerp(PAL.pale, clamp((t - 0.12) / 0.12, 0, 1));
    var block = hash2(gx >> 2, gy >> 2);       // ~12 m blocks: roof tint variety
    if (block > 0.72) tmp.lerp(PAL.brick, 0.30);
    else if (block < 0.18) tmp.lerp(PAL.slate, 0.28);
    var built = clamp((rough - 0.018) / 0.045, 0, 1);
    tmp.lerp(PAL.roof, built * 0.48);          // rough relief = rooftops
    var parkNoise = hash2(gx >> 5, gy >> 5);   // ~100 m park pockets
    if (rough < 0.016 && slope < 0.22)
      tmp.lerp(PAL.park, clamp((parkNoise - 0.48) * 2.2, 0, 0.82));
    if (slope > 0.42) tmp.lerp(PAL.steep, clamp((slope - 0.42) * 1.15, 0, 0.72));
    if (t > 0.17) tmp.lerp(PAL.pale, clamp((t - 0.17) * 3, 0, 0.55));
    var n = 0.94 + hash2(gx, gy) * 0.12;
    tmp.r *= n; tmp.g *= n; tmp.b *= n;
    return tmp;
  }

  function gridHeight(gx, gy) {
    gx = clamp(gx, 0, GRID - 1); gy = clamp(gy, 0, GRID - 1);
    var x0 = Math.floor(gx), y0 = Math.floor(gy);
    var x1 = Math.min(x0 + 1, GRID - 1), y1 = Math.min(y0 + 1, GRID - 1);
    var fx = gx - x0, fy = gy - y0;
    var h00 = heights[y0 * GRID + x0], h10 = heights[y0 * GRID + x1];
    var h01 = heights[y1 * GRID + x0], h11 = heights[y1 * GRID + x1];
    return (lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fy) / 65535) * RELIEF;
  }
  // World x,z in metres, tile centred on origin. Grid gy maps to +z.
  function oldhamGroundHeight(x, z) {
    return gridHeight((x / WORLD + 0.5) * (GRID - 1), (z / WORLD + 0.5) * (GRID - 1));
  }
  // The active city (Oldham relief or Castelia). Everything city-specific —
  // ground height, extent, spawn, map thumbnail, routing grid, collision —
  // goes through this object so more cities can slot in later.
  var city = null;
  var cities = {};
  var CITY_DEFS = [
    {id:'oldham',icon:'OM',nameAr:'أولدهام',nameEn:'Oldham',descAr:'طرق وأحياء من الخريطة الحقيقية',descEn:'Real street layout'},
    {id:'coastal',icon:'CH',nameAr:'تلال الساحل',nameEn:'Coastal Heights',descAr:'مدينة خيالية وجسر على البحر',descEn:'Fictional waterfront & bridge'},
    ...(window.CASTELIA_AVAILABLE ? [{id:'castelia',icon:'CC',nameAr:'كاستيليا',nameEn:'Castelia City',descAr:'مدينة وجسر',descEn:'Skyscrapers & bridge'}]:[])
  ];
  function groundHeight(x, z) {
    return city ? city.groundHeight(x, z) : oldhamGroundHeight(x, z);
  }
  function cityName() {
    return city ? (settings.lang === 'ar' ? city.nameAr : city.nameEn) : '';
  }
  function groundGradient(x, z) {
    var e = 4; // sample over 8 m for a smoothed slope
    return {
      x: (groundHeight(x + e, z) - groundHeight(x - e, z)) / (2 * e),
      z: (groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e)
    };
  }

  // ---------- renderer / scene ----------
  var container = document.getElementById('scene');
  var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.17;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  THREE.ColorManagement.enabled=true;
  container.appendChild(renderer.domElement);

  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b5d9);
  scene.fog = new THREE.Fog(0x9fc3e2, 350, 2600);
  var camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 5000);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(1,32,16),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,uniforms:{dusk:{value:1}},vertexShader:`varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`varying vec3 ray;uniform float dusk;void main(){vec3 d=normalize(ray);float t=pow(max(0.,d.y),0.47);vec3 horizon=mix(vec3(.78,.85,.91),vec3(.31,.45,.49),dusk);vec3 zenith=mix(vec3(.22,.49,.78),vec3(.068,.125,.19),dusk);float glow=pow(max(0.,dot(d,normalize(vec3(.7,.37,.4)))),12.);gl_FragColor=vec4(mix(horizon,zenith,t)+vec3(.18,.11,.05)*glow,1.);}`}));
  sky.frustumCulled=false;sky.renderOrder=-100;scene.add(sky);
  function renderScene(){sky.position.copy(camera.position);sky.scale.setScalar(camera.far*.76);renderer.render(scene,camera);}
  var hemi = new THREE.HemisphereLight(0xcfe6ff, 0x4a5a3a, 0.95);
  scene.add(hemi);
  var sun = new THREE.DirectionalLight(0xfff2d9, 2.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -70; sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70; sun.shadow.camera.bottom = -70;
  sun.shadow.camera.far = 400;
  sun.shadow.bias=-.00035;sun.shadow.normalBias=.085;
  scene.add(sun); scene.add(sun.target);

  var oldhamGroup = new THREE.Group();
  scene.add(oldhamGroup);

  // ---------- terrain mesh (high detail heightfield) ----------
  function buildLegacyTerrain() {
    if (oldhamGroup.userData.built) return;
    oldhamGroup.userData.built=true;
    var verts = new Float32Array(GRID * GRID * 3);
    var colors = new Float32Array(GRID * GRID * 3);
    var tmp = new THREE.Color();
    for (var gy = 0; gy < GRID; gy++) {
      for (var gx = 0; gx < GRID; gx++) {
        var i = gy * GRID + gx;
        var x = (gx / (GRID - 1) - 0.5) * WORLD;
        var z = (gy / (GRID - 1) - 0.5) * WORLD;
        var h = heights[i] / 65535 * RELIEF;
        verts[i * 3] = x; verts[i * 3 + 1] = h; verts[i * 3 + 2] = z;
        var hx = heights[gy * GRID + Math.min(gx + 1, GRID - 1)] - heights[gy * GRID + Math.max(gx - 1, 0)];
        var hz = heights[Math.min(gy + 1, GRID - 1) * GRID + gx] - heights[Math.max(gy - 1, 0) * GRID + gx];
        var slope = Math.hypot(hx, hz) / 65535 * RELIEF / (2 * WORLD / GRID);
        var lo = Infinity, hi = -Infinity;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var hv = heights[clamp(gy + dy, 0, GRID - 1) * GRID + clamp(gx + dx, 0, GRID - 1)];
          if (hv < lo) lo = hv;
          if (hv > hi) hi = hv;
        }
        cityColor(h / RELIEF, slope, (hi - lo) / 65535, gx, gy, tmp);
        colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
      }
    }
    var idx = new Uint32Array((GRID - 1) * (GRID - 1) * 6), k = 0;
    for (var y = 0; y < GRID - 1; y++) {
      for (var x2 = 0; x2 < GRID - 1; x2++) {
        var a = y * GRID + x2, b = a + 1, c = a + GRID, d = c + 1;
        idx[k++] = a; idx[k++] = c; idx[k++] = b;
        idx[k++] = b; idx[k++] = c; idx[k++] = d;
      }
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.96, metalness: 0.0
    }));
    mesh.receiveShadow = true;
    oldhamGroup.add(mesh);
  }

  // Clouds: soft flattened spheres drifting slowly.
  var clouds = new THREE.Group();
  (function buildClouds() {
    var mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.82 });
    for (var i = 0; i < 26; i++) {
      var cloud = new THREE.Group();
      var puffs = 3 + Math.floor(Math.random() * 3);
      for (var j = 0; j < puffs; j++) {
        var s = new THREE.Mesh(new THREE.SphereGeometry(28 + Math.random() * 42, 10, 8), mat);
        s.position.set(j * 42 - puffs * 20, Math.random() * 10, Math.random() * 26 - 13);
        s.scale.y = 0.42;
        cloud.add(s);
      }
      cloud.position.set(Math.random() * 2600 - 1300, 300 + Math.random() * 130, Math.random() * 2600 - 1300);
      clouds.add(cloud);
    }
    scene.add(clouds);
  })();

  // Boundary posts around the tile edge.
  (function buildBoundary() {
    var geo = new THREE.CylinderGeometry(0.16, 0.16, 2.4, 6);
    var mat = new THREE.MeshStandardMaterial({ color: 0x8b5cf6, emissive: 0x3b1470 });
    var half = WORLD / 2 - 14, step = 64, count = Math.floor(half * 2 / step) * 4;
    var inst = new THREE.InstancedMesh(geo, mat, count);
    var m = new THREE.Matrix4(), n = 0;
    for (var t = -half; t < half && n < count; t += step) {
      var pts = [[t, -half], [t, half], [-half, t], [half, t]];
      for (var j = 0; j < 4 && n < count; j++) {
        m.makeTranslation(pts[j][0], groundHeight(pts[j][0], pts[j][1]) + 1.2, pts[j][1]);
        inst.setMatrixAt(n++, m);
      }
    }
    inst.count = n;
    oldhamGroup.add(inst);
  })();

  // ---------- car ----------
  var carGroup = new THREE.Group();       // yaw + position
  var bodyGroup = new THREE.Group();      // suspension pitch/roll/bounce
  carGroup.add(bodyGroup);
  scene.add(carGroup);
  var wheelPivots = {};                   // name -> {steer:Group, spin:Group}
  var carModels = {};

  // Violet dust particles for the cinematic menu backdrop.
  var menuParticles = (function () {
    var count = 460, pos = new Float32Array(count * 3);
    for (var i = 0; i < count; i++) {
      var a = Math.random() * Math.PI * 2, r = 7 + Math.random() * 46;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = Math.random() * 17 + 0.4;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    var pts = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xc084fc, size: 0.34, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    scene.add(pts);
    return pts;
  })();
  function setMenuLighting(dusk) {
    if (dusk) {
      scene.background.set(0x142a38);
      scene.fog.color.set(0x243e4a);
      sun.color.set(0xffb37a); sun.intensity = 1.75;
      hemi.color.set(0xb6d4db); hemi.groundColor.set(0x343932); hemi.intensity = 0.62;
    } else {
      scene.background.set(0x87b5d9);
      scene.fog.color.set(0x9fc3e2);
      sun.color.set(0xfff2d9); sun.intensity = 2.1;
      hemi.color.set(0xcfe6ff); hemi.groundColor.set(0x4a5a3a); hemi.intensity = 0.95;
    }
    sky.material.uniforms.dusk.value=dusk?1:0;
    menuParticles.visible = dusk;
  }

  // ---------- settings (persisted) + menu state ----------
  var settings = { quality: 'medium', volume: 0.8, steerSens: 1.0, camDist: 1.0, lang: 'ar', transmission:'auto', car:'race' };
  try {
    var savedSettings = JSON.parse(localStorage.getItem('manualDriveSettings') || 'null');
    if (savedSettings) Object.assign(settings, savedSettings);
  } catch (e) { /* private mode etc. */ }
  if (!DriveGarage.cars[settings.car]) settings.car='race';
  if (!['auto','manual'].includes(settings.transmission)) settings.transmission='auto';
  var uiState = 'menu';           // menu | playing | pause | settings
  var settingsReturn = 'menu';
  var QUALITY = {
    low:    { pixelRatio: 0.78,  shadows: false, shadowSize: 512,  fogNear: 110, fogFar: 410, far: 1300, clouds: false,
              hintAr: 'أخف حمل — للموبايلات الضعيفة', hintEn: 'Lightest load — for weaker phones' },
    medium: { pixelRatio: 1.05, shadows: true,  shadowSize: 1024, fogNear: 180, fogFar: 680, far: 2400, clouds: true,
              hintAr: 'توازن بين الشكل والأداء', hintEn: 'Balance of looks and performance' },
    high:   { pixelRatio: 1.8,  shadows: true,  shadowSize: 2048, fogNear: 350, fogFar: 2600, far: 5000, clouds: true,
              hintAr: 'ظلال وتفاصيل أكثر', hintEn: 'Sharper shadows & more detail' },
    ultra:  { pixelRatio: 2.5,  shadows: true,  shadowSize: 4096, fogNear: 520, fogFar: 3700, far: 6000, clouds: true,
              hintAr: 'أقصى دقة ومسافة رؤية', hintEn: 'Maximum sharpness and view distance' }
  };
  function saveSettings() {
    try { localStorage.setItem('manualDriveSettings', JSON.stringify(settings)); } catch (e) {}
  }
  function applyQuality() {
    var q = QUALITY[settings.quality] || QUALITY.medium;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = q.shadows;
    sun.castShadow = q.shadows;
    if (sun.shadow.mapSize.x !== q.shadowSize) {
      sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    scene.fog.near = q.fogNear; scene.fog.far = q.fogFar;
    camera.far = q.far; camera.updateProjectionMatrix();
    clouds.visible = q.clouds;
    document.documentElement.dataset.quality = settings.quality;
    var stats = document.getElementById('graphicsStats');
    if(stats) stats.textContent = Math.round(renderer.getPixelRatio()*100) + '% · ' +
      (q.shadows ? (q.shadowSize + ' px ' + (settings.lang === 'ar' ? 'ظلال' : 'shadows')) : (settings.lang === 'ar' ? 'بلا ظلال' : 'No shadows'));
    if (city && city.sample) city.group.traverse(function(o){
      if (!o.isMesh) return;
      o.visible = (!o.userData.small || settings.quality !== 'low') && (!o.userData.variant || (o.userData.variant==='low')===(settings.quality==='low'||settings.quality==='medium')); 
      o.castShadow = !!o.userData.canCast && (settings.quality === 'high' || settings.quality === 'ultra');
      o.receiveShadow = q.shadows;
    });
    var aniso = Math.min(renderer.capabilities.getMaxAnisotropy(),
      { low: 1, medium: 4, high: 8, ultra: 16 }[settings.quality] || 8);
    scene.traverse(function (o) {
      if (o.material) {
        o.material.needsUpdate = true;
        if (o.material.map && o.material.map.anisotropy !== aniso) {
          o.material.map.anisotropy = aniso;
          o.material.map.needsUpdate = true;
        }
      }
    });
    if(city && !city.chunks && city.id==='castelia' && settings.quality==='low'){scene.fog.far=1350;}
    if (cities.castelia) {
      var cast = settings.quality === 'high' || settings.quality === 'ultra';
      var receive = settings.quality !== 'low';
      cities.castelia.group.traverse(function (o) {
        if (o.isMesh) { o.castShadow = cast; o.receiveShadow = receive; }
      });
    }
    var hint = document.getElementById('qualityHint');
    if (hint) hint.textContent = settings.lang === 'ar' ? q.hintAr : q.hintEn;
  }
  function applyLanguage() {
    document.documentElement.lang=settings.lang;
    $('mainMenu').querySelector('.garageBody').dir=settings.lang==='ar'?'rtl':'ltr';
    document.querySelectorAll('[data-ar]').forEach(function (el) {
      el.textContent = settings.lang === 'ar' ? el.dataset.ar : el.dataset.en;
    });
    var howto = document.getElementById('howto');
    if (howto) howto.innerHTML = settings.lang === 'ar'
      ? '🦶 <b>الكلتش</b> يسار، الفرامل وسط، البنزين يمين — اسحب الدواسات بإصبعك<br>' +
        '⚙️ بدّل الغيار من عصا الغيارات (لازم كلتش للأخير!)<br>' +
        '🛞 اسحب الستيرنغ أو اضغط الأسهم للتوجيه<br>' +
        '🗺️ اضغط الخريطة المصغرة لتحديد وجهة واتبع المسار الذهبي<br>' +
        '⌨️ كمبيوتر: W/S بنزين وفرامل، Shift كلتش، A/D توجيه، 1-5/R/N غيارات'
      : '🦶 <b>Clutch</b> left, brake middle, gas right — drag the pedals<br>' +
        '⚙️ Change gear with the stick (clutch fully down first!)<br>' +
        '🛞 Drag the steering wheel or hold the arrows<br>' +
        '🗺️ Open the map and follow the amber route<br>' +
        '⌨️ PC: W/S gas &amp; brake, Shift clutch, A/D steer, 1-5/R/N gears';
    if (typeof updatePrompt === 'function') updatePrompt();
    if (typeof updateStartBtn === 'function') updateStartBtn();
    if (typeof buildCityPicker === 'function' && document.getElementById('cityPick')) buildCityPicker();
    syncGarage();applyQuality();
    if (city) {
      $('minimapLbl').textContent = settings.lang==='ar'?city.nameAr:city.nameEn.toUpperCase();
      var sub = document.getElementById('menuSub');
      if (sub) sub.textContent = settings.lang === 'ar'
        ? 'قيادة حرّة أو دروس في ' + city.nameAr
        : 'Drive freely or take lessons in ' + city.nameEn;
    }
  }
  function syncSettingsUI() {
    document.querySelectorAll('#qualitySeg button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.q === settings.quality);
    });
    document.querySelectorAll('#langSeg button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.lang === settings.lang);
    });
    document.getElementById('volRange').value = Math.round(settings.volume * 100);
    document.getElementById('steerRange').value = Math.round(settings.steerSens * 100);
    document.getElementById('camRange').value = Math.round(settings.camDist * 100);
    document.getElementById('volVal').textContent = Math.round(settings.volume * 100) + '%';
    document.getElementById('steerVal').textContent = Math.round(settings.steerSens * 100) + '%';
    document.getElementById('camVal').textContent = Math.round(settings.camDist * 100) + '%';
  }
  function showOverlay(id) {
    document.body.classList.toggle('inMenu',!!id);
    if (id) {clearDrivingInput();if(document.activeElement instanceof HTMLElement)document.activeElement.blur();}
    ['mainMenu', 'pauseMenu', 'settingsMenu','creditsMenu'].forEach(function (o) {
      document.getElementById(o).classList.toggle('open', o === id);
    });
  }
  function openSettings(from) {
    settingsReturn = from;
    uiState = 'settings';
    syncSettingsUI(); applyQuality();
    showOverlay('settingsMenu');
  }
  function isAuto() { return !lessonMode && settings.transmission === 'auto'; }
  function updateMode() {
    document.body.classList.toggle('auto',isAuto());
    car.wheelSpin=0;
    $('modeBtn').innerHTML = lessonMode ? 'حرّ<br><small>Free</small>' : 'دروس<br><small>Lessons</small>';
    updateGearUI();
  }
  function syncGarage(){
    var autoDefault=settings.transmission==='auto';
    document.querySelectorAll('[data-transmission]').forEach(b=>{
      b.classList.toggle('on',b.dataset.transmission===settings.transmission);
      b.setAttribute('aria-pressed',b.dataset.transmission===settings.transmission);
    });
    var wrap=$('carPick');wrap.replaceChildren();
    Object.keys(DriveGarage.cars).forEach(id=>{
      var p=DriveGarage.cars[id], b=document.createElement('button');
      b.className='garageCar'+(settings.car===id?' on':''); b.dataset.car=id;
      b.setAttribute('aria-pressed',settings.car===id); b.style.setProperty('--swatch','#'+p.color.toString(16).padStart(6,'0'));
      b.innerHTML='<strong>'+(settings.lang==='ar'?p.ar:p.en)+'</strong><small>'+(settings.lang==='ar'?p.subAr:p.sub)+'</small>';
      b.addEventListener('click',()=>{settings.car=id;saveSettings();pickCar();resetCar();syncGarage();updatePrompt();});
      wrap.append(b);
    });
    $('howto').textContent = autoDefault ? (settings.lang==='ar'?'أوتوماتيك: اختر D وانطلق. توقّف قبل اختيار R.':'Automatic: select D and accelerate. Stop before selecting R.') :
      (settings.lang==='ar'?'مانيوال: شغّل المحرك واضغط الكلتش للتبديل.':'Manual: start the engine and press the clutch to shift.');
  }
  function pickCar(){
    const id=settings.car;
    if(!carModels[id]) {carModels[id]=DriveGarage.make(id);bodyGroup.add(carModels[id].root);}
    for(const k in carModels)carModels[k].root.visible=k===id;
    wheelPivots=carModels[id].wheels;
  }
  function startDriving(lessons) {
    lessonMode = lessons; lessonStep=0;cameraMode=0;safeRoadPose=null;safeRoadTick=0;if(document.activeElement instanceof HTMLElement)document.activeElement.blur();resetCar(); updateMode();
    uiState = 'playing'; showOverlay(null); setMenuLighting(false); updatePrompt(); initAudio();
  }

  // ---------- game state ----------
  var spawnGx = window.TERRAIN_DATA.spawn.gx, spawnGy = window.TERRAIN_DATA.spawn.gy;
  var spawn = {
    x: (spawnGx / (GRID - 1) - 0.5) * WORLD,
    z: (spawnGy / (GRID - 1) - 0.5) * WORLD
  };
  var drive = new Drivetrain(DriveGarage.cars[settings.car]);
  var autoBox = new Automatic();
  var safeRoadPose=null, safeRoadTick=0;
  var car = {
    x: spawn.x, z: spawn.z, heading: 0,           // heading 0 = -Z (north)
    prevX: spawn.x, prevZ: spawn.z, prevHeading: 0,
    y: groundHeight(spawn.x, spawn.z), vy: 0,
    pitch: 0, pitchVel: 0, roll: 0, rollVel: 0,
    steer: 0, steerInput: 0, yawRate: 0, wheelSpin: 0,
    longAccel: 0, prevSpeed: 0
  };
  var input = { throttle: 0, brake: 0, clutch: 0, handbrake: true };
  var inputTarget = { throttle: 0, brake: 0, clutch: 0 };
  var keys = {}, touchKeys = {}, steerButtons={};
  function clearDrivingInput(){
    keys={}; touchKeys={}; steerButtons={}; wheelDrag=null;
    inputTarget.throttle=0;inputTarget.brake=0;car.steerInput=0;
  }
  window.addEventListener('blur',clearDrivingInput);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearDrivingInput();});
  var cameraMode = 0; // 0 chase, 1 bonnet
  var camPos = new THREE.Vector3(car.x, car.y + 4, car.z + 10);
  var camFov = 62;

  function forwardVec(h) { return { x: Math.sin(h), z: -Math.cos(h) }; }
  function rightVec(h) { return { x: Math.cos(h), z: Math.sin(h) }; }

  // Camera-terrain collision: march the segment from the look target to the
  // desired camera position; if terrain blocks it, pull the camera in front
  // of the obstruction and lift it clear of the ground. Prevents the
  // inside-a-hill purple-screen frames on slopes.
  function terrainClearance(x, z) {
    return Math.max(
      groundHeight(x, z), groundHeight(x + 1.0, z), groundHeight(x - 1.0, z),
      groundHeight(x, z + 1.6), groundHeight(x, z - 1.6)) + 0.88;
  }
  function resolveCameraCollision(target, desired, minDist) {
    var dir=desired.clone().sub(target), dist=dir.length();
    if(dist<.001)return desired.clone();
    const steps=Math.max(20,Math.ceil(dist/.45));
    for(let i=1;i<=steps;i++){
      const t=i/steps, x=target.x+dir.x*t,z=target.z+dir.z*t,y=target.y+dir.y*t;
      if ((i>2 && y<terrainClearance(x,z)) || (city && city.collidesAt && city.collidesAt(x,z))){
        const safe=Math.max(0,(i-2)/steps);
        const p=target.clone().addScaledVector(dir,safe);
        p.y=Math.max(p.y,terrainClearance(p.x,p.z)+.35);
        if(safe*dist<minDist) p.y=Math.max(p.y,target.y+3.1);
        return p;
      }
    }
    const p=desired.clone();p.y=Math.max(p.y,terrainClearance(p.x,p.z));return p;
  }

  function resetCar(nearby) {
    drive = new Drivetrain(DriveGarage.cars[settings.car]);
    autoBox = new Automatic();
    var sp = city ? city.spawn : { x: spawn.x, z: spawn.z, heading: 0 };
    if (nearby && city.nav && safeRoadPose && Math.hypot(car.x-safeRoadPose.x,car.z-safeRoadPose.z)<235) sp=safeRoadPose;
    car.x = car.prevX = sp.x; car.z = car.prevZ = sp.z;
    car.heading = car.prevHeading = sp.heading || 0;
    car.y = groundHeight(car.x, car.z); car.vy = 0; car.wheelSpin=0;car.longAccel=0;
    routeOrigin=null;routeTimer=0;
    if(waypoint){route=computeRoute(car.x,car.z,waypoint.x,waypoint.z);routeOrigin={x:car.x,z:car.z};updateDistanceLabel();}
    camPos.set(car.x - Math.sin(car.heading)*9.5, car.y + (city.id==='coastal'?8:4.4), car.z + Math.cos(car.heading)*9.5);
    car.pitch = car.roll = car.pitchVel = car.rollVel = 0;
    car.steer = car.steerInput = car.yawRate = 0;
    clearDrivingInput();
    input.handbrake = !isAuto();
    if(isAuto()){drive.startEngine();drive.gear=1;}
    inputTarget.throttle = inputTarget.brake = inputTarget.clutch = 0;
    input.throttle = input.brake = input.clutch = 0;
    updateHandbrakeBtn(); updateGearUI(); updateStartBtn();
  }

  // ---------- audio (synthesised engine) ----------
  var audio = null;
  function initAudio() {
    if (audio) { if (audio.ctx.state === 'suspended') audio.ctx.resume(); return; }
    try {
      var ctx = new (window.AudioContext || window.webkitAudioContext)();
      var osc1 = ctx.createOscillator(); osc1.type = 'sawtooth';
      var osc2 = ctx.createOscillator(); osc2.type = 'square';
      var osc3 = ctx.createOscillator(); osc3.type = 'triangle';   // sub thump
      var subGain = ctx.createGain(); subGain.gain.value = 0.55;
      var filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 500;
      var gain = ctx.createGain(); gain.gain.value = 0;
      osc1.connect(filter); osc2.connect(filter);
      osc3.connect(subGain); subGain.connect(filter);
      filter.connect(gain); gain.connect(ctx.destination);
      osc1.start(); osc2.start(); osc3.start();
      audio = { ctx: ctx, osc1: osc1, osc2: osc2, osc3: osc3, filter: filter, gain: gain };
    } catch (e) { audio = null; }
  }
  function grindSound() {
    if (!audio) return;
    var ctx = audio.ctx, dur = 0.28;
    var buffer = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    var src = ctx.createBufferSource(); src.buffer = buffer;
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 6;
    var g = ctx.createGain(); g.gain.value = 0.22 * settings.volume;
    src.connect(bp); bp.connect(g); g.connect(ctx.destination); src.start();
  }
  function updateAudio() {
    if (!audio) return;
    var t = audio.ctx.currentTime;
    var rpm = Math.max(drive.rpm, 0);
    var freq = 52 + rpm * 0.019;
    audio.osc1.frequency.setTargetAtTime(freq, t, 0.03);
    audio.osc2.frequency.setTargetAtTime(freq * 2.02, t, 0.03);
    if (audio.osc3) audio.osc3.frequency.setTargetAtTime(freq * 0.5, t, 0.03);
    audio.filter.frequency.setTargetAtTime(380 + rpm * 0.16 + input.throttle * 500, t, 0.05);
    var target = (drive.engineOn ? 0.035 + input.throttle * 0.055 + rpm / 7000 * 0.03 : 0) * settings.volume;
    audio.gain.gain.setTargetAtTime(target, t, 0.06);
  }

  // ---------- UI helpers ----------
  var $ = function (id) { return document.getElementById(id); };
  var toastTimer = null;
  function toast(ar, en, kind) {
    var el = $('toast');
    el.innerHTML = ar + (en ? '<div style="font-size:14px;color:#e9e4ff">' + en + '</div>' : '');
    el.className = 'panel show ' + (kind || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'panel'; }, 2600);
  }
  function vibrate(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
  }
  function thudSound() {
    if (!audio) return;
    var ctx = audio.ctx, dur = 0.16;
    var buffer = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < data.length; i++)
      data[i] = Math.sin(i / ctx.sampleRate * Math.PI * 2 * 68) * (1 - i / data.length);
    var src = ctx.createBufferSource(); src.buffer = buffer;
    var g = ctx.createGain(); g.gain.value = 0.5 * settings.volume;
    src.connect(g); g.connect(ctx.destination); src.start();
  }
  var GEAR_POS = { 1: [0, 0], 3: [1, 0], 5: [2, 0], 0: [1, 1], 2: [0, 2], 4: [1, 2], '-1': [2, 2] };
  function updateGearUI() {
    var label = drive.gear === 0 ? 'N' : (drive.gear === -1 ? 'R' : String(drive.gear));
    $('gearNow').textContent = isAuto() && autoBox.mode==='D' ? 'D' + (drive.gear>0?drive.gear:'') : (isAuto()?autoBox.mode:label);
    document.querySelectorAll('[data-auto]').forEach(b=>b.classList.toggle('on',autoBox.mode===b.dataset.auto));
    document.querySelectorAll('.gbtn').forEach(function (b) {
      b.classList.toggle('on', parseInt(b.dataset.gear, 10) === drive.gear);
    });
    var knob = $('gearKnob'), pos = GEAR_POS[drive.gear] || GEAR_POS[0];
    if (knob) {
      knob.style.left = ((pos[0] + 0.5) / 3 * 100) + '%';
      knob.style.top = ((pos[1] + 0.5) / 3 * 100) + '%';
    }
  }
  function updateHandbrakeBtn() { $('handBtn').classList.toggle('on', input.handbrake); }
  function updateStartBtn() {
    var b = $('startBtn');
    if (!b) return;
    b.classList.toggle('running', drive.engineOn);
    b.innerHTML = drive.engineOn
      ? (settings.lang === 'ar' ? '⛔ إطفاء<small>STOP ENGINE</small>' : '⛔ Stop<small>STOP ENGINE</small>')
      : (settings.lang === 'ar' ? '🔑 تشغيل<small>START ENGINE</small>' : '🔑 Start<small>START ENGINE</small>');
  }

  // ---------- lessons ----------
  var lessonMode = true, lessonStep = 0, lessonHold = 0, reverseStart = null;
  var lessons = [
    { ar: 'شغّل المحرك بزر التشغيل 🔑', en: 'Start the engine',
      check: function () { return drive.engineOn; } },
    { ar: 'ادعس الكلتش للأخير 🦶', en: 'Press the clutch fully down',
      check: function () { return input.clutch > 0.9; } },
    { ar: 'حط الغيار الأول (1)', en: 'Select 1st gear',
      check: function () { return drive.gear === 1; } },
    { ar: 'ارفع الكلتش ببطء لنقطة العض (المنطقة الخضرا) وزيد بنزين شوي', en: 'Lift the clutch slowly to the bite point, add a little gas',
      check: function () { return input.clutch > 0.42 && input.clutch < 0.68 && drive.rpm > 1050; } },
    { ar: 'نزّل فرامل اليد وامشِ بسلاسة', en: 'Release the handbrake and move off smoothly',
      check: function () { return !input.handbrake && drive.speed > 1.6; } },
    { ar: 'بدّل للغيار الثاني (كلتش → 2 → ارفع الكلتش)', en: 'Shift up to 2nd gear',
      check: function () { return drive.gear === 2 && drive.speed > 4; } },
    { ar: 'بدّل للغيار الثالث وتجوّل بالمدينة', en: 'Shift to 3rd and explore the city',
      check: function () { return drive.gear === 3 && drive.speed > 8; } },
    { ar: 'خفف ووقف بسلاسة: فرامل + كلتش قبل ما توقف', en: 'Slow down and stop smoothly: brake + clutch before stopping',
      check: function () { return Math.abs(drive.speed) < 0.2 && (input.clutch > 0.85 || drive.gear === 0) && drive.engineOn; } },
    { ar: 'طلعة على مرتفع: وقف على منحدر، بعدين امشِ بدون ما ترجع لورا', en: 'Hill start: stop on a slope, then move off without rolling back',
      check: function (s) { return s.slopeAccel > 0.65 && drive.speed > 1.4 && drive.gear >= 1; } },
    { ar: 'ريوس: حط R وارجع لورا مسافة منيحة', en: 'Reverse: select R and reverse a good distance',
      check: function () {
        if (drive.gear === -1 && reverseStart === null) reverseStart = { x: car.x, z: car.z };
        if (drive.gear !== -1) reverseStart = null;
        return reverseStart && Math.hypot(car.x - reverseStart.x, car.z - reverseStart.z) > 14;
      } },
    { ar: 'أحسنت! 🎉 خلصت الدروس — تجوّل بحرية بالمدينة', en: 'Well done! Lessons complete — free-roam the city',
      check: function () { return false; } }
  ];
  function updatePrompt() {
    if (!lessonMode) {
      $('promptStep').textContent = (isAuto() ? (settings.lang==='ar'?'أوتوماتيك':'Automatic') : (settings.lang==='ar'?'مانيوال':'Manual')) + ' · ' + DriveGarage.cars[settings.car][settings.lang];
      $('promptStep').dir = settings.lang==='ar' ? 'rtl' : 'ltr';
      $('promptAr').textContent = settings.lang === 'ar'
        ? 'قيادة حرة في ' + cityName() : 'Free driving in ' + cityName();
      $('promptEn').textContent = settings.lang === 'ar'
        ? 'افتح الخريطة وحدّد وجهة'
        : 'Open map to set a route';
      return;
    }
    var step = lessons[Math.min(lessonStep, lessons.length - 1)];
    $('promptStep').textContent = 'درس ' + Math.min(lessonStep + 1, lessons.length) + ' / ' + lessons.length;
    $('promptAr').textContent = settings.lang === 'ar' ? step.ar : step.en;
    $('promptEn').textContent = settings.lang === 'ar' ? step.en : step.ar;
  }
  function updateLessons(dt, slopeAccel) {
    if (!lessonMode || lessonStep >= lessons.length - 1) return;
    if (lessons[lessonStep].check({ slopeAccel: slopeAccel })) {
      lessonHold += dt;
      if (lessonHold > 0.55) {
        lessonStep++; lessonHold = 0; reverseStart = null;
        updatePrompt();
        toast('أحسنت! ✅', 'Well done!', 'good');
      }
    } else lessonHold = 0;
  }

  // ---------- GTA-style map: thumbnail, routing, minimap, full map ----------
  var mapThumb = document.createElement('canvas');
  mapThumb.width = mapThumb.height = 512;
  (function paintThumb() {
    var ctx = mapThumb.getContext('2d');
    var img = ctx.createImageData(512, 512);
    var tmp = new THREE.Color();
    for (var py = 0; py < 512; py++) {
      for (var px = 0; px < 512; px++) {
        var gx = Math.floor(px / 512 * (GRID - 1)), gy = Math.floor(py / 512 * (GRID - 1));
        var h = heights[gy * GRID + gx] / 65535;
        var hx = heights[gy * GRID + Math.min(gx + 2, GRID - 1)] - heights[gy * GRID + Math.max(gx - 2, 0)];
        var hz = heights[Math.min(gy + 2, GRID - 1) * GRID + gx] - heights[Math.max(gy - 2, 0) * GRID + gx];
        var slope = Math.hypot(hx, hz) / 65535 * RELIEF / (4 * WORLD / GRID);
        var lo = Infinity, hi = -Infinity;
        for (var dy = -2; dy <= 2; dy += 2) for (var dx = -2; dx <= 2; dx += 2) {
          var hv = heights[clamp(gy + dy, 0, GRID - 1) * GRID + clamp(gx + dx, 0, GRID - 1)];
          if (hv < lo) lo = hv;
          if (hv > hi) hi = hv;
        }
        cityColor(h, slope, (hi - lo) / 65535, gx, gy, tmp);
        var shade = clamp(0.80 + hx / 65535 * 5, 0.55, 1.22); // hillshade
        var i = (py * 512 + px) * 4;
        img.data[i] = clamp(tmp.r * 255 * shade, 0, 255);
        img.data[i + 1] = clamp(tmp.g * 255 * shade, 0, 255);
        img.data[i + 2] = clamp(tmp.b * 255 * shade, 0, 255);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  })();

  var waypoint = null;          // {x, z} world metres
  var route = null;             // [{x,z}, ...] world metres
  var routeOrigin = null, routeTimer = 0;
  var beam = new THREE.Mesh(
    new THREE.CylinderGeometry(2.2, 2.2, 260, 18, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfab764, transparent: true, opacity: 0.35,
      side: THREE.DoubleSide, depthWrite: false }));
  beam.visible = false;
  scene.add(beam);
  var beamRing = new THREE.Mesh(
    new THREE.RingGeometry(5, 7, 36),
    new THREE.MeshBasicMaterial({ color: 0xffd284, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
  beamRing.rotation.x = -Math.PI / 2;
  beamRing.visible = false;
  scene.add(beamRing);

  // A* over a 160x160 routing grid; slope-based cost prefers flat ground.
  var RGRID = 160, RCELL = WORLD / RGRID;
  var routeHeights = new Float32Array(RGRID * RGRID);
  for (var rgy = 0; rgy < RGRID; rgy++)
    for (var rgx = 0; rgx < RGRID; rgx++)
      routeHeights[rgy * RGRID + rgx] =
        gridHeight((rgx + 0.5) / RGRID * (GRID - 1), (rgy + 0.5) / RGRID * (GRID - 1));
  cities.oldham = {
    id: 'oldham', nameAr: 'أولدهام', nameEn: 'Oldham', group: oldhamGroup,
    extentW: WORLD, extentD: WORLD, thumb: mapThumb,
    spawn: { x: spawn.x, z: spawn.z, heading: 0 },
    groundHeight: oldhamGroundHeight, collide: false, waterY: null,
    route: { cols: RGRID, rows: RGRID, cellW: RCELL, cellD: RCELL,
             heights: routeHeights, originX: -WORLD / 2, originZ: -WORLD / 2 }
  };
  city = cities.oldham;
  function cellOf(x, z) {
    var r = city.route;
    return {
      x: clamp(Math.floor((x - r.originX) / r.cellW), 0, r.cols - 1),
      y: clamp(Math.floor((z - r.originZ) / r.cellD), 0, r.rows - 1)
    };
  }
  function computeRoute(fromX, fromZ, toX, toZ) {
    if(city.nav) return city.nav.find(city.nav.snap(fromX,fromZ,75),city.nav.snap(toX,toZ,6));
    var r = city.route, RC = r.cols, RR = r.rows;
    var start = cellOf(fromX, fromZ), goal = cellOf(toX, toZ);
    var startI = start.y * RC + start.x, goalI = goal.y * RC + goal.x;
    var gScore = new Float32Array(RC * RR).fill(Infinity);
    var came = new Int32Array(RC * RR).fill(-1);
    var closed = new Uint8Array(RC * RR);
    var heap = [], heapF = [];
    function push(i, f) {
      heap.push(i); heapF.push(f);
      var c = heap.length - 1;
      while (c > 0) {
        var p = (c - 1) >> 1;
        if (heapF[p] <= heapF[c]) break;
        var ti = heap[p]; heap[p] = heap[c]; heap[c] = ti;
        var tf = heapF[p]; heapF[p] = heapF[c]; heapF[c] = tf;
        c = p;
      }
    }
    function pop() {
      var top = heap[0], last = heap.pop(), lastF = heapF.pop();
      if (heap.length) {
        heap[0] = last; heapF[0] = lastF;
        var c = 0;
        for (;;) {
          var l = c * 2 + 1, r = l + 1, m = c;
          if (l < heap.length && heapF[l] < heapF[m]) m = l;
          if (r < heap.length && heapF[r] < heapF[m]) m = r;
          if (m === c) break;
          var ti = heap[m]; heap[m] = heap[c]; heap[c] = ti;
          var tf = heapF[m]; heapF[m] = heapF[c]; heapF[c] = tf;
          c = m;
        }
      }
      return top;
    }
    gScore[startI] = 0;
    push(startI, 0);
    var dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
    var found = false, guard = 0;
    while (heap.length && guard++ < 500000) {
      var cur = pop();
      if (cur === goalI) { found = true; break; }
      if (closed[cur]) continue;
      closed[cur] = 1;
      var cx = cur % RC, cy = (cur / RC) | 0;
      for (var d = 0; d < 8; d++) {
        var nx = cx + dirs[d][0], ny = cy + dirs[d][1];
        if (nx < 0 || ny < 0 || nx >= RC || ny >= RR) continue;
        var ni = ny * RC + nx;
        if (closed[ni] || (r.surface && (r.surface[ni]&1) && ni!==goalI)) continue;
        if (r.surface && dirs[d][0] && dirs[d][1] && ((r.surface[cy*RC+nx]|r.surface[ny*RC+cx])&1)) continue;
        var stepDist = Math.hypot(dirs[d][0] * r.cellW, dirs[d][1] * r.cellD);
        var dh = r.heights[ni] - r.heights[cur];
        var slope = Math.abs(dh) / stepDist;
        var cost = stepDist * (1 + Math.pow(slope * 5, 2)) * (slope > 1.1 ? 14 : 1);
        // In a collision city, walls (building faces) are near-impassable
        // and water is slow going, so routes follow streets and the bridge.
        if (city.collide && Math.abs(dh) > 1.15) cost *= 250;
        if (city.waterY !== null && r.heights[ni] < city.waterY) cost *= 6;
        if (r.surface) cost *= (r.surface[ni]&4) ? 15 : (r.surface[ni]&2) ? 1 : 2.4;
        var g = gScore[cur] + cost;
        if (g < gScore[ni]) {
          gScore[ni] = g; came[ni] = cur;
          var hx = (nx - goal.x) * r.cellW, hy = (ny - goal.y) * r.cellD;
          push(ni, g + Math.hypot(hx, hy));
        }
      }
    }
    if (!found && came[goalI] === -1) return null;
    var cells = [], node = goalI;
    while (node !== -1) { cells.push(node); node = came[node]; }
    cells.reverse();
    var pts = [{ x: fromX, z: fromZ }];
    for (var i = 1; i < cells.length - 1; i += r.surface?1:2) {
      pts.push({
        x: r.originX + ((cells[i] % RC) + 0.5) * r.cellW,
        z: r.originZ + (((cells[i] / RC) | 0) + 0.5) * r.cellD
      });
    }
    pts.push({ x: toX, z: toZ });
    // Chaikin smoothing (2 passes) for a flowing route line.
    for (var pass = 0; pass < (r.surface?0:2); pass++) {
      var smooth = [pts[0]];
      for (var j = 0; j < pts.length - 1; j++) {
        smooth.push({ x: pts[j].x * 0.75 + pts[j + 1].x * 0.25, z: pts[j].z * 0.75 + pts[j + 1].z * 0.25 });
        smooth.push({ x: pts[j].x * 0.25 + pts[j + 1].x * 0.75, z: pts[j].z * 0.25 + pts[j + 1].z * 0.75 });
      }
      smooth.push(pts[pts.length - 1]);
      pts = smooth;
    }
    return pts;
  }
  function routeLength() {
    if (!route) return 0;
    var total = 0;
    for (var i = 1; i < route.length; i++)
      total += Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z);
    return total;
  }
  function setWaypoint(x, z) {
    waypoint = { x: clamp(x, -city.extentW / 2 + 20, city.extentW / 2 - 20),
                 z: clamp(z, -city.extentD / 2 + 20, city.extentD / 2 - 20) };
    if(city.nav){
      const snapped=city.nav.snap(waypoint.x,waypoint.z);
      if(!snapped){clearWaypoint(false);return false;}
      waypoint={x:snapped.x,z:snapped.z};
    }
    route = computeRoute(car.x, car.z, waypoint.x, waypoint.z);
    if(city.nav&&!route){clearWaypoint(false);return false;}
    routeOrigin = { x: car.x, z: car.z };
    var gy = groundHeight(waypoint.x, waypoint.z);
    beam.position.set(waypoint.x, gy + 130, waypoint.z);
    beamRing.position.set(waypoint.x, gy + 0.4, waypoint.z);
    beam.visible = beamRing.visible = true;
    updateDistanceLabel();return true;
  }
  function clearWaypoint(arrived) {
    waypoint = null; route = null;
    beam.visible = beamRing.visible = false;
    updateDistanceLabel();
    if (arrived) { toast('وصلت! 🎉', 'You have arrived!', 'good'); vibrate([45, 60, 45]); }
  }
  function updateDistanceLabel() {
    var el = $('mapDist');
    if (!el) return;
    if (!waypoint) { el.textContent = ''; return; }
    if(!route){el.textContent=settings.lang==='ar'?'خارج المسار':'Off route';return;}
    var d = routeLength();
    el.textContent = d >= 1000 ? (d / 1000).toFixed(2) + ' km' : Math.round(d) + ' m';
  }

  // Minimap: rotating (GTA-style), car centred, route + waypoint drawn.
  var minimap = $('minimap'), mmCtx = minimap.getContext('2d');
  function drawMinimap() {
    var S = minimap.width, C = S / 2, view = 420; // metres across
    var scale = S / view;
    mmCtx.clearRect(0, 0, S, S);
    mmCtx.save();
    mmCtx.beginPath(); mmCtx.arc(C, C, C - 2, 0, Math.PI * 2); mmCtx.clip();
    mmCtx.translate(C, C);
    mmCtx.rotate(-car.heading);
    mmCtx.translate(-car.x * scale, -car.z * scale);
    mmCtx.drawImage(city.thumb, -city.extentW / 2 * scale, -city.extentD / 2 * scale,
      city.extentW * scale, city.extentD * scale);
    if (route && route.length > 1) {
      mmCtx.beginPath();
      route.forEach(function (p, i) {
        if (i === 0) mmCtx.moveTo(p.x * scale, p.z * scale);
        else mmCtx.lineTo(p.x * scale, p.z * scale);
      });
      mmCtx.strokeStyle = '#ffc971'; mmCtx.lineWidth = 7; mmCtx.lineJoin = 'round';
      mmCtx.stroke();
      mmCtx.strokeStyle = '#fff1cd'; mmCtx.lineWidth = 2.5; mmCtx.stroke();
    }
    if (waypoint) {
      mmCtx.beginPath();
      mmCtx.arc(waypoint.x * scale, waypoint.z * scale, 11, 0, Math.PI * 2);
      mmCtx.fillStyle = '#ffc971'; mmCtx.fill();
      mmCtx.lineWidth = 4; mmCtx.strokeStyle = '#fff'; mmCtx.stroke();
    }
    mmCtx.restore();
    // North indicator + car arrow (always pointing up).
    mmCtx.save();
    mmCtx.translate(C, C); mmCtx.rotate(-car.heading);
    mmCtx.fillStyle = '#fff'; mmCtx.font = 'bold 20px system-ui'; mmCtx.textAlign = 'center';
    mmCtx.fillText('N', 0, -C + 24);
    mmCtx.restore();
    mmCtx.beginPath();
    mmCtx.moveTo(C, C - 15); mmCtx.lineTo(C - 10, C + 12); mmCtx.lineTo(C, C + 6); mmCtx.lineTo(C + 10, C + 12);
    mmCtx.closePath();
    mmCtx.fillStyle = '#fff'; mmCtx.fill();
    mmCtx.lineWidth = 3; mmCtx.strokeStyle = '#4b3216'; mmCtx.stroke();
    mmCtx.beginPath(); mmCtx.arc(C, C, C - 2, 0, Math.PI * 2);
    mmCtx.lineWidth = 4; mmCtx.strokeStyle = 'rgba(255,201,113,.8)'; mmCtx.stroke();
  }

  // Full map overlay: fills the landscape screen (canvas + side panel),
  // pan/zoom, tap to set waypoint.
  var fullMap = { open: false, scale: 0, cx: 0, cz: 0 };
  function sizeFullMapCanvas() {
    var c = $('fullMapCanvas');
    var w = c.clientWidth || window.innerWidth;
    var h = c.clientHeight || window.innerHeight;
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    return c;
  }
  function fullMapMinScale() {
    var c = $('fullMapCanvas');
    return Math.min(c.width / city.extentW, c.height / city.extentD) * 0.95; // whole city fits
  }
  function clampFullMapScale() {
    fullMap.scale = clamp(fullMap.scale, fullMapMinScale(), 6);
  }
  function openFullMap() {
    if (uiState !== 'playing') return;
    clearDrivingInput();
    fullMap.open = true;
    $('fullMap').style.display = 'flex';
    var c = sizeFullMapCanvas();
    // Fill the screen: scale to the long dimension, centred on the car.
    // Zoom out (buttons/pinch/wheel) reveals the whole city.
    fullMap.scale = Math.max(c.width / city.extentW, c.height / city.extentD);
    fullMap.cx = car.x; fullMap.cz = car.z;
    drawFullMap();
  }
  function closeFullMap() {
    clearDrivingInput();
    fullMap.open = false;
    $('fullMap').style.display = 'none';
  }
  function fullMapToWorld(px, py) {
    var c = $('fullMapCanvas');
    var r = c.getBoundingClientRect();
    var lx = (px - r.left) * c.width / Math.max(r.width, 1);
    var ly = (py - r.top) * c.height / Math.max(r.height, 1);
    return {
      x: fullMap.cx + (lx - c.width / 2) / fullMap.scale,
      z: fullMap.cz + (ly - c.height / 2) / fullMap.scale
    };
  }
  function drawFullMap() {
    if (!fullMap.open) return;
    var c = sizeFullMapCanvas(), ctx = c.getContext('2d');
    ctx.fillStyle = '#17202b'; ctx.fillRect(0, 0, c.width, c.height);
    // faint survey grid so areas beyond the tile still read as map
    ctx.strokeStyle = 'rgba(148,163,184,.14)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (var gx = 0; gx <= c.width; gx += 72) { ctx.moveTo(gx, 0); ctx.lineTo(gx, c.height); }
    for (var gy = 0; gy <= c.height; gy += 72) { ctx.moveTo(0, gy); ctx.lineTo(c.width, gy); }
    ctx.stroke();
    ctx.save();
    ctx.translate(c.width / 2, c.height / 2);
    ctx.scale(fullMap.scale, fullMap.scale);
    ctx.translate(-fullMap.cx, -fullMap.cz);
    ctx.drawImage(city.thumb, -city.extentW / 2, -city.extentD / 2, city.extentW, city.extentD);
    ctx.strokeStyle = 'rgba(191,209,211,.66)'; ctx.lineWidth = 3 / fullMap.scale;
    ctx.strokeRect(-city.extentW / 2, -city.extentD / 2, city.extentW, city.extentD);
    if (route && route.length > 1) {
      ctx.beginPath();
      route.forEach(function (p, i) { i === 0 ? ctx.moveTo(p.x, p.z) : ctx.lineTo(p.x, p.z); });
      ctx.strokeStyle = '#ffc971'; ctx.lineWidth = 7 / fullMap.scale; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.strokeStyle = '#fff1cd'; ctx.lineWidth = 2.5 / fullMap.scale; ctx.stroke();
    }
    ctx.restore();
    function marker(wx, wz, draw) {
      draw(c.width / 2 + (wx - fullMap.cx) * fullMap.scale,
           c.height / 2 + (wz - fullMap.cz) * fullMap.scale);
    }
    if (waypoint) marker(waypoint.x, waypoint.z, function (x, y) {
      ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2);
      ctx.fillStyle = '#ffc971'; ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 17px system-ui'; ctx.textAlign = 'center';
      ctx.beginPath();ctx.arc(x,y,3.2,0,Math.PI*2);ctx.fillStyle='#422f13';ctx.fill();
    });
    marker(car.x, car.z, function (x, y) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(car.heading);
      ctx.beginPath();
      ctx.moveTo(0, -16); ctx.lineTo(-11, 13); ctx.lineTo(0, 7); ctx.lineTo(11, 13);
      ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#4b3216'; ctx.stroke();
      ctx.restore();
    });
    var dEl = $('fullMapDist');
    if (dEl) dEl.textContent = waypoint
      ? (!route ? (settings.lang==='ar'?'خارج المسار':'Off route') : (settings.lang==='ar'?'المسافة: ':'Distance: ') + (routeLength() >= 1000
          ? (routeLength() / 1000).toFixed(2) + ' km' : Math.round(routeLength()) + (settings.lang==='ar'?' متر':' m')))
      : (settings.lang==='ar'?'اضغط على الخريطة لتحديد وجهة':'Tap the map to set a destination');
  }

  // ---------- input: pedals, steering, gears, buttons, keyboard ----------
  function bindPedal(id, key, springBack) {
    var el = $(id), track = el.querySelector('.track'), active = null;
    function setFromEvent(e) {
      var r = track.getBoundingClientRect();
      inputTarget[key] = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
    }
    track.addEventListener('pointerdown', function (e) {
      if (uiState!=='playing' || fullMap.open || active!==null) return;
      initAudio(); active = e.pointerId; touchKeys[key]=true;
      track.setPointerCapture(e.pointerId); setFromEvent(e); e.preventDefault();
    });
    track.addEventListener('pointermove', function (e) {
      if (active === e.pointerId) setFromEvent(e);
    });
    function release(e) {
      if (active !== e.pointerId) return;
      active = null; delete touchKeys[key];
      if (springBack) inputTarget[key] = 0;
    }
    track.addEventListener('pointerup', release);
    track.addEventListener('pointercancel', release);
    track.addEventListener('lostpointercapture', release);
  }
  bindPedal('pedalClutch', 'clutch', false);   // clutch stays where you leave it
  bindPedal('pedalBrake', 'brake', true);
  bindPedal('pedalGas', 'throttle', true);

  var wheelEl = $('wheel'), wheelDrag = null;
  wheelEl.addEventListener('pointerdown', function (e) {
    if(wheelDrag || fullMap.open || uiState!=='playing')return;
    initAudio();
    wheelDrag = { id: e.pointerId, x: e.clientX, steer: car.steerInput };
    wheelEl.setPointerCapture(e.pointerId); e.preventDefault();
  });
  wheelEl.addEventListener('pointermove', function (e) {
    if (wheelDrag && wheelDrag.id === e.pointerId)
      car.steerInput = clamp(wheelDrag.steer + (e.clientX - wheelDrag.x) / 95, -1, 1);
  });
  function wheelRelease(e) { if (wheelDrag && wheelDrag.id === e.pointerId) wheelDrag = null; }
  wheelEl.addEventListener('pointerup', wheelRelease);
  wheelEl.addEventListener('pointercancel', wheelRelease);
  wheelEl.addEventListener('lostpointercapture', wheelRelease);
  [['steerL', -1], ['steerR', 1]].forEach(function (pair) {
    var el = $(pair[0]);
    el.addEventListener('pointerdown', function(e){
      if(uiState!=='playing'||fullMap.open)return;
      initAudio(); steerButtons[e.pointerId]=pair[1];el.setPointerCapture(e.pointerId); e.preventDefault();
    });
    ['pointerup','pointercancel','lostpointercapture'].forEach(ev=>el.addEventListener(ev,e=>delete steerButtons[e.pointerId]));
  });
  function selectAuto(mode){
    if(!autoBox.select(mode,drive.speed,Math.max(input.brake,inputTarget.brake))) {
      toast('توقّف قبل تبديل اتجاه السيارة','Stop before changing direction','bad');return;
    }
    updateGearUI();
  }
  document.querySelectorAll('[data-auto]').forEach(b=>b.addEventListener('click',()=>selectAuto(b.dataset.auto)));

  function trySelectGear(g) {
    if(uiState!=='playing'||fullMap.open)return;
    initAudio();
    if (isAuto()){if (g===1 || g===0 || g===-1)selectAuto(g===1?'D':g===-1?'R':'N');return;}
    var before = drive.gear;
    drive.selectGear(g, Math.max(input.clutch, inputTarget.clutch));
    if (drive.gear !== before) updateGearUI();
  }
  document.querySelectorAll('.gbtn').forEach(function (b) {
    b.addEventListener('click', function () { trySelectGear(parseInt(b.dataset.gear, 10)); });
  });

  function toggleEngine() {
    initAudio();
    if (drive.engineOn) { drive.stopEngine(); toast('طفيت المحرك', 'Engine off'); }
    else {
      drive.clutchPedal = Math.max(input.clutch, inputTarget.clutch);
      if (drive.startEngine()) toast('المحرك اشتغل 🔑', 'Engine started', 'good');
      else toast('ادعس الكلتش أو حط N لتشغيل المحرك', 'Press the clutch or select N to start', 'bad');
    }
    updateStartBtn();
  }
  $('startBtn').addEventListener('click', toggleEngine);
  $('handBtn').addEventListener('click', function () {
    initAudio(); input.handbrake = !input.handbrake; updateHandbrakeBtn();
  });
  $('camBtn').addEventListener('click', function () {
    cameraMode = (cameraMode + 1) % 2;
    camFov += 7;   // soft punch that eases back — smooth view change
    toast(cameraMode === 0 ? 'كاميرا خلفية 🎥' : 'كاميرا الكبوت 🎥',
          cameraMode === 0 ? 'Chase camera' : 'Bonnet camera');
  });
  $('resetBtn').addEventListener('click', function () {
    cameraMode=0;resetCar(!lessonMode); lessonStep=0;updatePrompt();toast('رجعت لنقطة آمنة','Returned to a safe point');
  });
  $('modeBtn').addEventListener('click', function () {
    if (Math.abs(drive.speed)>1) {toast('وقّف السيارة أولاً','Stop the car first','bad');return;}
    lessonMode = !lessonMode;lessonStep=0;resetCar();updateMode();updatePrompt();
  });
  $('minimapWrap').addEventListener('click', function () { initAudio(); openFullMap(); });
  $('fullMapClose').addEventListener('click', closeFullMap);
  $('fullMapClear').addEventListener('click', function () { clearWaypoint(false); drawFullMap(); });
  $('fullMapZoomIn').addEventListener('click', function () { fullMap.scale *= 1.35; clampFullMapScale(); drawFullMap(); });
  $('fullMapZoomOut').addEventListener('click', function () { fullMap.scale /= 1.35; clampFullMapScale(); drawFullMap(); });
  (function bindFullMap() {
    var c = $('fullMapCanvas'), pointers = {}, downAt = 0, downPos = null, moved = false, pinchDist = 0;
    c.addEventListener('pointerdown', function (e) {
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      downAt = performance.now(); downPos = { x: e.clientX, y: e.clientY }; moved = false;
      c.setPointerCapture(e.pointerId);
      var ids = Object.keys(pointers);
      if (ids.length === 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    c.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId]) return;
      var prev = pointers[e.pointerId];
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pointers);
      if (ids.length === 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        var d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist > 0) { fullMap.scale *= d / pinchDist; clampFullMapScale(); }
        pinchDist = d; moved = true;
      } else {
        var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
        if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 9) moved = true;
        if (moved) { fullMap.cx -= dx / fullMap.scale; fullMap.cz -= dy / fullMap.scale; }
      }
      drawFullMap();
    });
    function up(e) {
      var wasTap = !moved && performance.now() - downAt < 450 && Object.keys(pointers).length === 1;
      delete pointers[e.pointerId];
      if (wasTap) {
        var w = fullMapToWorld(e.clientX, e.clientY);
        const ok=setWaypoint(w.x,w.z);
        const hint=$('fullMapDist');
        toast(ok?'تم تحديد الوجهة':'ما في طريق متصل قريب',ok?'Route set':'No connected road nearby',ok?'good':'bad');
        if(!ok)requestAnimationFrame(function(){hint.textContent=settings.lang==='ar'?'ما في طريق متصل قريب من هالنقطة':'No connected road near that point';});
        drawFullMap();
      }
    }
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', function (e) { delete pointers[e.pointerId]; });
    c.addEventListener('wheel', function (e) {
      e.preventDefault();
      fullMap.scale *= (e.deltaY < 0 ? 1.15 : 0.87); clampFullMapScale();
      drawFullMap();
    }, { passive: false });
  })();

  window.addEventListener('keydown', function (e) {
    if (fullMap.open){if(!e.repeat && ['KeyM','Escape'].includes(e.code)) closeFullMap();return;}
    if (uiState!=='playing'){if(uiState==='pause' && !e.repeat && ['KeyP','Escape'].includes(e.code))togglePause();return;}
    if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.preventDefault();
    keys[e.code] = true; initAudio();
    if (e.repeat) return;
    if (e.code === 'Space') { e.preventDefault(); input.handbrake = !input.handbrake; updateHandbrakeBtn(); }
    if (e.code === 'Enter') {e.preventDefault();toggleEngine();}
    if (e.code === 'KeyV') cameraMode = (cameraMode + 1) % 2;
    if (e.code === 'KeyM') fullMap.open ? closeFullMap() : openFullMap();
    if (e.code === 'Escape' || e.code === 'KeyP') togglePause();
    if (e.code.startsWith('Digit')) {
      var n = parseInt(e.code.slice(5), 10);
      if (n >= 0 && n <= 5) trySelectGear(n);
    }
    if (e.code === 'KeyG' && isAuto()) selectAuto('D');
    if (e.code === 'KeyR') trySelectGear(-1);
    if (e.code === 'KeyN') trySelectGear(0);
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  function pollKeyboard(dt) {
    if (keys.KeyW || keys.ArrowUp) inputTarget.throttle = clamp(inputTarget.throttle + dt * 2.4, 0, 1);
    else if (!touchKeys.throttle) inputTarget.throttle = clamp(inputTarget.throttle - dt * 3.2, 0, 1);
    if (keys.KeyS || keys.ArrowDown) inputTarget.brake = clamp(inputTarget.brake + dt * 3, 0, 1);
    else if(!touchKeys.brake) inputTarget.brake = clamp(inputTarget.brake - dt * 4, 0, 1);
    if (keys.ShiftLeft || keys.ShiftRight || keys.KeyC) inputTarget.clutch = clamp(inputTarget.clutch + dt * 2.6, 0, 1);
    else if (keys.KeyX) inputTarget.clutch = clamp(inputTarget.clutch - dt * 1.6, 0, 1);
    if (keys.KeyA || keys.ArrowLeft) car.steerInput = clamp(car.steerInput - dt * 2.6, -1, 1);
    else if (keys.KeyD || keys.ArrowRight) car.steerInput = clamp(car.steerInput + dt * 2.6, -1, 1);
    else if(Object.keys(steerButtons).length)car.steerInput=Object.values(steerButtons).at(-1);
    else if (!wheelDrag) car.steerInput *= Math.pow(0.001, dt); // self-centre
  }

  // ---------- physics step (fixed timestep) ----------
  var toastCooldown = 0;
  function physicsStep(dt) {
    pollKeyboard(dt);
    // Filtered analogue inputs: smooth, but clutch stays precise.
    function approach(cur, target, rate) {
      var d = target - cur, maxStep = rate * dt;
      return cur + clamp(d, -maxStep, maxStep);
    }
    input.throttle = approach(input.throttle, inputTarget.throttle, 6.5);
    input.brake = approach(input.brake, inputTarget.brake, 9);
    input.clutch = approach(input.clutch, inputTarget.clutch, 13);

    car.prevX = car.x; car.prevZ = car.z; car.prevHeading = car.heading;
    var fwd = forwardVec(car.heading), right = rightVec(car.heading);
    var grad = groundGradient(car.x, car.z);
    var slopeF = grad.x * fwd.x + grad.z * fwd.z;
    var slopeAccel = clamp(9.81 * slopeF / Math.sqrt(1 + grad.x * grad.x + grad.z * grad.z), -3.6, 3.6);

    var prevSpeed = drive.speed;
    var oldGear=drive.gear;
    var control={throttle:input.throttle,brake:input.brake,clutch:input.clutch,handbrake:input.handbrake,slopeAccel:slopeAccel,automatic:isAuto()};
    if(control.automatic) autoBox.step(dt,drive,control);
    drive.step(dt,control);
    if(oldGear!==drive.gear)updateGearUI();
    car.longAccel = lerp(car.longAccel, (drive.speed - prevSpeed) / dt, 0.12);

    // Events: stall / grind / judder.
    toastCooldown -= dt;
    while (drive.events.length) {
      var ev = drive.events.shift();
      if (ev === 'grind') {
        grindSound(); vibrate(45);
        if (toastCooldown <= 0) { toast('⚙️ ادعس الكلتش قبل تبديل الغيار!', 'Press the clutch before changing gear!', 'bad'); toastCooldown = 2; }
      } else if (ev === 'stall') {
        vibrate([70, 50, 70]);
        updateStartBtn();
        toast('طفي المحرك! 😬 ادعس كلتش وشغّل من جديد', 'Stalled! Clutch down and restart', 'bad');
      } else if (ev === 'judder' && toastCooldown <= 0) {
        toast('السيارة عم ترجف — غيار عالي على سرعة واطية', 'Juddering — gear too high for this speed', 'bad');
        toastCooldown = 3;
      }
    }

    // Steering: speed-sensitive lock, gradual turn-in, grip-limited yaw.
    var speed = drive.speed;
    var maxSteer = clamp(0.58 / (1 + Math.abs(speed) * 0.055), 0.11, 0.58);
    var steerTarget = clamp(car.steerInput * settings.steerSens, -1, 1) * maxSteer;
    car.steer = approach(car.steer, steerTarget, 3.8);
    var desiredYaw = speed / 2.55 * Math.tan(car.steer);
    var maxYaw = DriveGarage.cars[settings.car].grip / Math.max(Math.abs(speed), 1.2); // tyre grip limit -> understeer
    desiredYaw = clamp(desiredYaw, -maxYaw, maxYaw);
    car.yawRate = lerp(car.yawRate, desiredYaw, 1 - Math.exp(-dt * 7));
    car.heading += car.yawRate * dt;
    fwd = forwardVec(car.heading); right = rightVec(car.heading);
    var moveX = fwd.x * speed * dt, moveZ = fwd.z * speed * dt;
    if (city.collide) {
      // Building collision: the Castelia heightfield holds the topmost
      // surface, so a wall shows up as a big height step. Block steps
      // over ~1.15 m (kerbs and ramps pass, building faces don't),
      // sliding along the wall where possible, with a gentle bump.
      var refH = groundHeight(car.x, car.z);
      var blockedAt = function (px, pz) {
        var pts = [[0,0],[2.14,0],[2.14,.91],[2.14,-.91],[-2.14,0],[-2.14,.91],[-2.14,-.91],[0,.95],[0,-.95]];
        for (var i = 0; i < pts.length; i++) {
          var sx = px + fwd.x * pts[i][0] + right.x * pts[i][1];
          var sz = pz + fwd.z * pts[i][0] + right.z * pts[i][1];
          if (city.collidesAt ? city.collidesAt(sx,sz) : groundHeight(sx, sz) > refH + 1.15) return true;
        }
        return false;
      };
      if (!blockedAt(car.x + moveX, car.z + moveZ)) {
        car.x += moveX; car.z += moveZ;
      } else if (!blockedAt(car.x + moveX, car.z)) {
        car.x += moveX; drive.speed *= 0.82;
      } else if (!blockedAt(car.x, car.z + moveZ)) {
        car.z += moveZ; drive.speed *= 0.82;
      } else {
        if (Math.abs(drive.speed) > 1.2) { thudSound(); vibrate(35); }
        drive.speed *= 0.25;
        car.heading=car.prevHeading;car.yawRate=0;fwd=forwardVec(car.heading);right=rightVec(car.heading);
        if (toastCooldown <= 0 && Math.abs(speed) > 2) {
          toast('اصطدمت بمبنى! 🏢', 'You hit a building!', 'bad'); toastCooldown = 2.5;
        }
      }
      // Water: heavy drag so the bay is slow going, streets are faster.
      if (city.sample ? (city.sample(car.x,car.z)&4) : city.waterY !== null && groundHeight(car.x, car.z) < city.waterY) {
        drive.speed *= Math.exp(-dt * 1.15);
        if (toastCooldown <= 0) {
          toast('أنت بالمي! 🌊 ارجع للبر', 'You are in the water! Head back to land', 'bad');
          toastCooldown = 3;
        }
      }
    } else {
      car.x += moveX; car.z += moveZ;
    }

    // Boundary: invisible wall at the city edge.
    var limX = city.extentW / 2 - 18, limZ = city.extentD / 2 - 18;
    if (Math.abs(car.x) > limX || Math.abs(car.z) > limZ) {
      car.x = clamp(car.x, -limX, limX); car.z = clamp(car.z, -limZ, limZ);
      drive.speed *= 0.45;
      if (toastCooldown <= 0) { toast('وصلت لحد المدينة — ارجع للداخل', 'Edge of the city — turn back', 'bad'); toastCooldown = 3; }
    }

    // Suspension: sample ground at the four wheels, spring the body.
    var wheelLocal = [[0.81, 1.29], [-0.83, 1.29], [0.82, -1.25], [-0.84, -1.25]]; // [left+, forward+]
    var wh = wheelLocal.map(function (w) {
      var wx = car.x - right.x * w[0] + fwd.x * w[1];
      var wz = car.z - right.z * w[0] + fwd.z * w[1];
      return groundHeight(wx, wz);
    });
    if (city.collide) {
      var centreH = groundHeight(car.x, car.z);
      wh = wh.map(function (h) { return Math.min(h, centreH + 1.5); });
    }
    var groundY = (wh[0] + wh[1] + wh[2] + wh[3]) / 4;
    if(city.nav && !lessonMode){
      safeRoadTick-=dt;
      if(safeRoadTick<=0){
        safeRoadTick=1.5;
        if(city.nav.road(car.x,car.z)>=56 && !(city.sample(car.x,car.z)&5))safeRoadPose={x:car.x,z:car.z,heading:car.heading};
      }
    }
    if (car.y > groundY + 0.32 && car.vy <= 0.5) {
      car.vy -= 9.81 * dt;               // airborne over a crest
      car.y += car.vy * dt;
      if (car.y < groundY) car.y = groundY; // landing -> spring compresses next steps
    } else {
      var springAccel = (groundY - car.y) * 58 - car.vy * 10.5;
      car.vy += springAccel * dt;
      car.y += car.vy * dt;
      if (car.y < groundY - 0.2) { car.y = groundY - 0.2; car.vy = Math.max(car.vy, 0); }
    }
    var frontH = (wh[0] + wh[1]) / 2, rearH = (wh[2] + wh[3]) / 2;
    var leftH = (wh[0] + wh[2]) / 2, rightH = (wh[1] + wh[3]) / 2;
    var latAccel = speed * car.yawRate;
    var pitchTarget = -Math.atan2(frontH - rearH, 2.54) - clamp(car.longAccel, -6, 6) * 0.011;
    var rollTarget = Math.atan2(leftH - rightH, 1.64) - clamp(latAccel, -9, 9) * 0.012;
    car.pitchVel += ((pitchTarget - car.pitch) * 34 - car.pitchVel * 9.5) * dt;
    car.pitch += car.pitchVel * dt;
    car.rollVel += ((rollTarget - car.roll) * 34 - car.rollVel * 9.5) * dt;
    car.roll += car.rollVel * dt;

    car.wheelSpin += speed / 0.33 * dt;

    // Route refresh + arrival.
    if (waypoint) {
      routeTimer -= dt;
      if (routeTimer <= 0 && routeOrigin &&
          Math.hypot(car.x - routeOrigin.x, car.z - routeOrigin.z) > (city.nav?16:55)) {
        route = computeRoute(car.x, car.z, waypoint.x, waypoint.z);
        routeOrigin = { x: car.x, z: car.z };
        routeTimer = 1.6;
        updateDistanceLabel();
      }
      if (Math.hypot(waypoint.x - car.x, waypoint.z - car.z) < 18) clearWaypoint(true);
    }
    updateLessons(dt, slopeAccel);
  }

  // ---------- HUD ----------
  var tach = $('tach'), tachCtx = tach.getContext('2d');
  function drawTach() {
    var ctx = tachCtx, W = tach.width, H = tach.height;
    ctx.clearRect(0, 0, W, H);
    var cx = W / 2, cy = H * 0.86, R = W * 0.42;
    var start = Math.PI * 0.92, sweep = Math.PI * 1.16;
    function angle(rpm) { return start + sweep * clamp(rpm / 8000, 0, 1); }
    ctx.lineWidth = 15; ctx.strokeStyle = '#243e4b';
    ctx.beginPath(); ctx.arc(cx, cy, R, start, start + sweep); ctx.stroke();
    ctx.strokeStyle = '#e5484d';
    ctx.beginPath(); ctx.arc(cx, cy, R, angle(7000), angle(8000)); ctx.stroke();
    var grad = ctx.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, '#a96f35'); grad.addColorStop(0.65, '#ffc971');
    grad.addColorStop(1, drive.rpm > 6400 ? '#e5484d' : '#fff1cd');
    ctx.strokeStyle = grad;
    ctx.shadowColor = drive.rpm > 6400 ? 'rgba(229,72,77,.9)' : 'rgba(255,189,101,.59)';
    ctx.shadowBlur = 14;
    ctx.beginPath(); ctx.arc(cx, cy, R, start, angle(Math.max(drive.rpm, 0))); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#c7d8da'; ctx.font = 'bold 21px system-ui'; ctx.textAlign = 'center';
    for (var k = 0; k <= 8; k++) {
      var a = angle(k * 1000);
      ctx.fillText(String(k), cx + Math.cos(a) * (R - 30), cy + Math.sin(a) * (R - 30) + 7);
    }
    var na = angle(Math.max(drive.rpm, 0));
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(na) * (R - 14), cy + Math.sin(na) * (R - 14)); ctx.stroke();
    ctx.fillStyle = '#f4bd70';
    ctx.beginPath(); ctx.arc(cx, cy, 11, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#a8c1ca'; ctx.font = 'bold 16px system-ui';
    ctx.fillText('rpm ×1000', cx, cy - 26);
  }
  function setPedalVisual(id, value) {
    var el = $(id);
    el.querySelector('.fill').style.height = (value * 100) + '%';
    el.querySelector('.pad').style.bottom = 'calc(6px + ' + (value * 62) + '%)';
    el.classList.toggle('pressed', value > 0.04);
  }
  var biteWas = false, biteVibeAt = 0;
  var distTick = 0;
  function updateHUD(dt) {
    drawTach();
    var mph = Math.abs(drive.speed) * 2.23694, kmh = Math.abs(drive.speed) * 3.6;
    $('speedMph').textContent = String(Math.round(mph));
    $('speedKmh').textContent = Math.round(kmh) + ' km/h';
    $('clutchFill').style.width = (input.clutch * 100) + '%';
    var inBite = input.clutch > 0.35 && input.clutch < 0.65 && drive.gear !== 0 && drive.engineOn;
    $('clutchBar').classList.toggle('bite', inBite);
    if (inBite && !biteWas && performance.now() - biteVibeAt > 600) {
      vibrate(9); biteVibeAt = performance.now();   // feel the bite point
    }
    biteWas = inBite;
    $('gearNow').classList.toggle('shift', drive.rpm > 6400 && drive.gear > 0);
    setPedalVisual('pedalClutch', inputTarget.clutch);
    setPedalVisual('pedalBrake', inputTarget.brake);
    setPedalVisual('pedalGas', inputTarget.throttle);
    wheelEl.style.transform = 'rotate(' + (car.steerInput * 115) + 'deg)';
    drawMinimap();
    if (fullMap.open) drawFullMap();
    distTick -= dt;
    if (waypoint && distTick <= 0) { updateDistanceLabel(); distTick = 0.5; }
  }

  // ---------- render loop: fixed-step physics + interpolation ----------
  var FIXED = 1 / 120, accumulator = 0, lastTime = performance.now();
  function angleLerp(a, b, t) {
    var d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min((now - lastTime) / 1000, 0.15);
    if(city && city.animate)city.animate(now/1000);
    if(city && city.chunks){
      var limit = {low:460, medium:760, high:1650, ultra:2700}[settings.quality] || 760;
      for(const chunk of city.chunks.values())chunk.visible=Math.abs(chunk.userData.x-car.x)<limit && Math.abs(chunk.userData.z-car.z)<limit;
    }
    lastTime = now;
    if (uiState === 'menu') {
      carGroup.visible=true;
      // Slow orbit of the car/city behind the main menu.
      var ang = now * 0.00007;
      carGroup.position.set(car.x, car.y, car.z);
      carGroup.rotation.order = 'YXZ';
      carGroup.rotation.y = Math.PI - car.heading;
      camera.position.copy(resolveCameraCollision(
        new THREE.Vector3(car.x, car.y + 1, car.z),
        new THREE.Vector3(car.x + Math.sin(ang) * 15, car.y + 5.2, car.z + Math.cos(ang) * 15), 6));
      camera.lookAt(car.x, car.y + 1, car.z);
      if (camera.fov !== 55) { camera.fov = 55; camera.updateProjectionMatrix(); }
      sun.position.set(car.x + 140, car.y + 210, car.z + 80);
      sun.target.position.set(car.x, car.y, car.z);
      menuParticles.position.set(car.x, car.y, car.z);
      menuParticles.rotation.y = now * 0.000045;
      menuParticles.material.opacity = 0.68 + Math.sin(now * 0.0016) * 0.2;
      clouds.children.forEach(function (c, i) {
        c.position.x += dt * (2.2 + (i % 5) * 0.5);
        if (c.position.x > 1500) c.position.x = -1500;
      });
      renderScene();
      return;
    }
    if (uiState === 'pause' || uiState === 'settings') {
      if(!frame.lastPaused || frame.shownQuality!==settings.quality){renderScene();frame.shownQuality=settings.quality;}
      frame.lastPaused=true;
      return;
    }
    if(fullMap.open){accumulator=0;return;}
    accumulator += dt;
    var steps = 0;
    while (accumulator >= FIXED && steps < 20) {
      physicsStep(FIXED);
      accumulator -= FIXED;
      steps++;
    }
    if (steps === 20) accumulator = 0;
    var alpha = clamp(accumulator / FIXED, 0, 1);

    var ix = lerp(car.prevX, car.x, alpha);
    var iz = lerp(car.prevZ, car.z, alpha);
    var ih = angleLerp(car.prevHeading, car.heading, alpha);
    var fwd = forwardVec(ih);
    carGroup.position.set(ix, car.y, iz);
    carGroup.rotation.order = 'YXZ';
    carGroup.rotation.y = Math.PI - ih;
    bodyGroup.rotation.x = car.pitch;
    bodyGroup.rotation.z = car.roll;
    ['FL', 'FR'].forEach(function (n) {
      if (wheelPivots[n]) wheelPivots[n].steer.rotation.y = -car.steer;
    });
    Object.keys(wheelPivots).forEach(function (n) {
      wheelPivots[n].spin.rotation.x = car.wheelSpin;
    });

    // Smooth chase camera with lag + speed FOV; bonnet view alternative.
    var speedAbs = Math.abs(drive.speed);
    var desired;
    carGroup.visible=cameraMode===0;
    if (cameraMode === 0) {
      desired = new THREE.Vector3(
        ix - fwd.x * (8.6 + speedAbs * 0.09) * settings.camDist,
        car.y + (city.id==='coastal'?7.3:4.35) + speedAbs * 0.02,
        iz - fwd.z * (8.6 + speedAbs * 0.09) * settings.camDist);
      camPos.lerp(desired, 1 - Math.exp(-dt * 4.2));
      camPos.copy(resolveCameraCollision(
        new THREE.Vector3(ix, car.y + 1.15, iz), camPos, 3.6));
      if (Math.hypot(camPos.x-ix,camPos.z-iz)<5.8) camPos.y=Math.max(camPos.y,car.y+5.2);
      camera.position.copy(camPos);
      camera.lookAt(ix + fwd.x * 4, car.y + 1.0, iz + fwd.z * 4);
    } else {
      desired = new THREE.Vector3(ix + fwd.x * 0.75, car.y + 1.18, iz + fwd.z * 0.75);
      camPos.lerp(desired, 1 - Math.exp(-dt * 18));
      if(city.collidesAt && city.collidesAt(camPos.x,camPos.z)) camPos.copy(desired);
      camPos.y = Math.max(camPos.y, terrainClearance(camPos.x, camPos.z));
      camera.position.copy(camPos);
      camera.lookAt(ix + fwd.x * 30, car.y + 0.9, iz + fwd.z * 30);
    }
    var targetFov = 62 + clamp(speedAbs / 55, 0, 1) * 13;
    camFov = lerp(camFov, targetFov, 1 - Math.exp(-dt * 2.5));
    if (Math.abs(camera.fov - camFov) > 0.05) {
      camera.fov = camFov;
      camera.updateProjectionMatrix();
    }

    sun.position.set(ix + 140, car.y + 210, iz + 80);
    sun.target.position.set(ix, car.y, iz);
    clouds.children.forEach(function (c, i) {
      c.position.x += dt * (2.2 + (i % 5) * 0.5);
      if (c.position.x > 1500) c.position.x = -1500;
    });
    if (beamRing.visible) {
      var s = 1 + Math.sin(now * 0.004) * 0.16;
      beamRing.scale.set(s, s, 1);
    }
    updateAudio();
    updateHUD(dt);
    renderScene();
  }

  window.addEventListener('resize', function () {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (fullMap.open) {
      sizeFullMapCanvas();
      clampFullMapScale();
      drawFullMap();
    }
  });



  // ---------- Castelia City: streamed packs, full fidelity ----------
  var casteliaLoading = null;
  function fetchWithProgress(url, onBytes) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error(url + ' HTTP ' + res.status);
      if (!res.body || !res.body.getReader) {
        return res.arrayBuffer().then(function (buf) { onBytes(buf.byteLength); return buf; });
      }
      var reader = res.body.getReader(), chunks = [], received = 0;
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) {
            var buf = new ArrayBuffer(received), u8 = new Uint8Array(buf), off = 0;
            chunks.forEach(function (c) { u8.set(c, off); off += c.byteLength; });
            return buf;
          }
          chunks.push(r.value); received += r.value.byteLength;
          onBytes(r.value.byteLength);
          return pump();
        });
      }
      return pump();
    });
  }
  function loadCastelia(onProgress) {
    if (cities.castelia) return Promise.resolve(cities.castelia);
    if (casteliaLoading) return casteliaLoading;
    var base = 'data/castelia/';
    var totalBytes = 58 * 1024 * 1024, doneBytes = 0; // refined by manifest sizes if present
    function tick(n) {
      doneBytes += n;
      if (onProgress) onProgress(Math.min(doneBytes / totalBytes, 0.99));
    }
    casteliaLoading = fetch(base + 'manifest.json')
      .then(function (r) { if (!r.ok) throw new Error('manifest HTTP ' + r.status); return r.json(); })
      .then(function (man) {
        if (man.totalBytes) totalBytes = man.totalBytes;
        var jobs = [];
        var geoBufs = [], texBufs = [], heightBuf = null, mapBlob = null;
        for (var i = 0; i < man.geoPacks; i++) (function (i) {
          jobs.push(fetchWithProgress(base + 'geo' + i + '.bin', tick)
            .then(function (b) { geoBufs[i] = b; }));
        })(i);
        for (var j = 0; j < man.texPacks; j++) (function (j) {
          jobs.push(fetchWithProgress(base + 'tex' + j + '.bin', tick)
            .then(function (b) { texBufs[j] = b; }));
        })(j);
        jobs.push(fetchWithProgress(base + 'height.bin', tick)
          .then(function (b) { heightBuf = b; }));
        jobs.push(fetchWithProgress(base + 'map.jpg', tick)
          .then(function (b) { mapBlob = new Blob([b], { type: 'image/jpeg' }); }));
        return Promise.all(jobs).then(function () {
          return buildCastelia(man, geoBufs, texBufs, heightBuf, mapBlob);
        });
      })
      .then(function (c) {
        cities.castelia = c;
        casteliaLoading = null;
        if (onProgress) onProgress(1);
        return c;
      })
      .catch(function (err) { casteliaLoading = null; throw err; });
    return casteliaLoading;
  }
  function buildCastelia(man, geoBufs, texBufs, heightBuf, mapBlob) {
    return new Promise(function (resolve) {
      var group = new THREE.Group();
      group.visible = false;
      // textures from packs (original bytes, blob URLs)
      var texObjs = man.textures.map(function (t) {
        var blob = new Blob([texBufs[t.pack].slice(t.off, t.off + t.len)], { type: t.mime });
        var tex = new THREE.TextureLoader().load(URL.createObjectURL(blob));
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        return tex;
      });
      var mats = man.materials.map(function (m) {
        var glassy = /glass|translucent/i.test(m.name || '');
        var opacity = m.opacity < 1 ? m.opacity : (glassy ? 0.55 : 1);
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(m.kd[0], m.kd[1], m.kd[2]),
          map: m.tex !== null && m.tex !== undefined ? texObjs[m.tex] : null,
          roughness: glassy ? 0.25 : 0.92, metalness: glassy ? 0.35 : 0.0,
          side: THREE.DoubleSide,
          transparent: opacity < 1, opacity: opacity
        });
      });
      man.meshes.forEach(function (mesh) {
        var buf = geoBufs[mesh.pack], v = mesh.vcount;
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(
          new Float32Array(buf, mesh.off, v * 3), 3));
        var nor8 = new Int8Array(buf, mesh.off + v * 12, v * 4);
        var normals = new Float32Array(v * 3);
        for (var i = 0; i < v; i++) {
          normals[i * 3] = nor8[i * 4] / 127;
          normals[i * 3 + 1] = nor8[i * 4 + 1] / 127;
          normals[i * 3 + 2] = nor8[i * 4 + 2] / 127;
        }
        geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(
          new Float32Array(buf, mesh.off + v * 16, v * 2), 2));
        geo.setIndex(new THREE.BufferAttribute(
          new Uint32Array(buf, mesh.off + v * 24, mesh.icount), 1));
        var b = mesh.bounds;
        geo.boundingSphere = new THREE.Sphere(
          new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2),
          Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2);
        var m3 = new THREE.Mesh(geo, mats[mesh.m]);
        m3.castShadow = true; m3.receiveShadow = true;
        group.add(m3);
      });
      scene.add(group);
      // heightfield ground (decimetres, topmost surface)
      var grid = man.grid, hdata = new Int16Array(heightBuf);
      var W = man.extent.w, D = man.extent.d;
      function casteliaGround(x, z) {
        var gx = clamp((x + W / 2) / grid.cell - 0.5, 0, grid.cols - 1);
        var gz = clamp((z + D / 2) / grid.cell - 0.5, 0, grid.rows - 1);
        var x0 = Math.floor(gx), z0 = Math.floor(gz);
        var x1 = Math.min(x0 + 1, grid.cols - 1), z1 = Math.min(z0 + 1, grid.rows - 1);
        var fx = gx - x0, fz = gz - z0;
        var h00 = hdata[z0 * grid.cols + x0], h10 = hdata[z0 * grid.cols + x1];
        var h01 = hdata[z1 * grid.cols + x0], h11 = hdata[z1 * grid.cols + x1];
        return lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz) / 10;
      }
      // routing grid: 8 m cells sampled from the heightfield
      var step = 4, rcols = Math.ceil(grid.cols / step), rrows = Math.ceil(grid.rows / step);
      var rheights = new Float32Array(rcols * rrows);
      for (var rz = 0; rz < rrows; rz++)
        for (var rx = 0; rx < rcols; rx++)
          rheights[rz * rcols + rx] =
            hdata[Math.min(rz * step + 2, grid.rows - 1) * grid.cols +
                  Math.min(rx * step + 2, grid.cols - 1)] / 10;
      var img = new Image();
      img.onload = function () {
        var thumb = document.createElement('canvas');
        thumb.width = img.width; thumb.height = img.height;
        thumb.getContext('2d').drawImage(img, 0, 0);
        resolve({
          id: 'castelia', nameAr: 'كاستيليا', nameEn: 'Castelia City', group: group,
          extentW: W, extentD: D, thumb: thumb,
          spawn: man.spawn, groundHeight: casteliaGround,
          collide: true, waterY: man.waterY,
          route: { cols: rcols, rows: rrows, cellW: grid.cell * step, cellD: grid.cell * step,
                   heights: rheights, originX: -W / 2, originZ: -D / 2 }
        });
      };
      img.onerror = function () { img.onload(); };
      img.src = URL.createObjectURL(mapBlob);
    });
  }
  function switchCity(next) {
    if (city && city.group) city.group.visible = false;
    city = next;
    safeRoadPose=null;safeRoadTick=0;
    city.group.visible = true;
    clearWaypoint(false);
    lessonStep = 0;
    resetCar();
    updatePrompt();
    $('minimapLbl').textContent = settings.lang==='ar'?city.nameAr:city.nameEn.toUpperCase();
    $('menuSub').textContent = settings.lang === 'ar'
      ? 'قيادة حرّة أو دروس في ' + city.nameAr
      : 'Drive freely or take lessons in ' + city.nameEn;
    camPos.set(car.x - Math.sin(car.heading)*9.5, car.y + 4.25, car.z + Math.cos(car.heading)*9.5);
    applyQuality();
    document.querySelectorAll('.cityCard').forEach(function (card) {
      card.classList.toggle('on', card.dataset.city === city.id);
      card.setAttribute('aria-pressed',card.dataset.city === city.id);
      var badge = card.querySelector('.badge');
      if (badge) badge.textContent = card.dataset.city === city.id
        ? (settings.lang === 'ar' ? '✓ مختارة' : '✓ Selected')
        : (settings.lang === 'ar' ? 'اختر' : 'Select');
    });
  }
  function selectCity(id) {
    initAudio();
    if (city && city.id === id && city.sample) return;
    if (cities[id] && (id!=='oldham' || cities[id].sample)) { if(city!==cities[id])switchCity(cities[id]); return; }
    var def = CITY_DEFS.filter(function (d) { return d.id === id; })[0];
    var overlay = $('loading');
    $('loadTitle').textContent = settings.lang === 'ar'
      ? 'جاري تحميل ' + def.nameAr + '…' : 'Loading ' + def.nameEn + '…';
    $('loadLabel').textContent = settings.lang === 'ar'
      ? 'المدينة كاملة بكل تفاصيلها — لحظات بس'
      : 'The full city with every detail — just a moment';
    overlay.classList.add('open');
    var setBar = function (f) {
      $('loadBar').style.width = Math.round(f * 100) + '%';
      $('loadPct').textContent = Math.round(f * 100) + '%';
    };
    setBar(0);
    $('menuStart').disabled=true;
    $('menuLessons').disabled=true;
    var load = id === 'castelia' ? loadCastelia(setBar) : loadDriveWorld(id==='oldham'?'oldham3d':id,setBar).then(c=>{cities[c.id]=c;scene.add(c.group);return c;});
    return load.then(function (c) {
      overlay.classList.remove('open');$('menuStart').disabled=false;$('menuLessons').disabled=false;
      switchCity(c);
      // Selection is visible in the menu; no HUD toast needed.
    }).catch(function (err) {
      overlay.classList.remove('open');$('menuStart').disabled=false;$('menuLessons').disabled=false;
      if(id==='oldham'&&!cities.oldham.sample){ $('menuStart').disabled=true;$('menuLessons').disabled=true; $('menuSub').textContent=settings.lang==='ar'?'تعذّر تحميل أولدهام. اضغط لإعادة المحاولة.':'Oldham could not load. Tap it to retry.'; }
      toast('ما قدرت أحمّل المدينة 😬', 'City failed to load: ' + err.message, 'bad');
    });
  }
  function buildCityPicker() {
    var wrap = $('cityPick');
    wrap.innerHTML = '';
    CITY_DEFS.forEach(function (def) {
      var card = document.createElement('button'); card.type='button';
      card.className = 'cityCard' + (city && city.id === def.id ? ' on' : '');
      card.dataset.city = def.id;
      card.setAttribute('aria-pressed',city&&city.id===def.id);
      card.innerHTML = '<div class="ico">' + def.icon + '</div>' +
        '<div class="nm">' + (settings.lang === 'ar' ? def.nameAr : def.nameEn) + '</div>' +
        '<div class="ds">' + (settings.lang === 'ar' ? def.descAr : def.descEn) + '</div>' +
        '<span class="badge">' + (city && city.id === def.id
          ? (settings.lang === 'ar' ? '✓ مختارة' : '✓ Selected')
          : (settings.lang === 'ar' ? 'اختر' : 'Select')) + '</span>';
      card.addEventListener('click', function () { selectCity(def.id); });
      wrap.appendChild(card);
    });
  }

  // ---------- menu / pause / settings wiring ----------
  function togglePause() {
    if (uiState === 'playing') { uiState = 'pause'; showOverlay('pauseMenu'); }
    else if (uiState === 'pause') { uiState = 'playing'; showOverlay(null); }
  }
  document.querySelectorAll('[data-transmission]').forEach(b=>b.addEventListener('click',()=>{settings.transmission=b.dataset.transmission;saveSettings();resetCar();updateMode();syncGarage();updatePrompt();}));
  $('creditsOpen').addEventListener('click',()=>{uiState='settings';showOverlay('creditsMenu');});
  $('creditsClose').addEventListener('click',()=>{uiState='menu';showOverlay('mainMenu');});
  $('menuStart').addEventListener('click', function () { startDriving(false); });
  $('menuLessons').addEventListener('click', function () { startDriving(true); });
  $('menuSettings').addEventListener('click', function () { openSettings('menu'); });
  $('pauseBtn').addEventListener('click', function () { initAudio(); togglePause(); });
  $('pauseResume').addEventListener('click', togglePause);
  $('pauseRestart').addEventListener('click', function () {
    resetCar(); lessonStep = 0; updatePrompt();
    uiState = 'playing'; showOverlay(null);
  });
  $('pauseSettings').addEventListener('click', function () { openSettings('pause'); });
  $('pauseHome').addEventListener('click', function () {
    uiState = 'menu'; lessonMode=false; closeFullMap(); showOverlay('mainMenu'); setMenuLighting(true); updateMode();
  });
  $('settingsBack').addEventListener('click', function () {
    uiState = settingsReturn;
    showOverlay(settingsReturn === 'menu' ? 'mainMenu'
      : settingsReturn === 'pause' ? 'pauseMenu' : null);
  });
  document.querySelectorAll('#qualitySeg button').forEach(function (b) {
    b.addEventListener('click', function () {
      settings.quality = b.dataset.q;
      saveSettings(); applyQuality(); syncSettingsUI();
    });
  });
  document.querySelectorAll('#langSeg button').forEach(function (b) {
    b.addEventListener('click', function () {
      settings.lang = b.dataset.lang;
      saveSettings(); applyLanguage(); applyQuality(); syncSettingsUI();
    });
  });
  $('volRange').addEventListener('input', function (e) {
    settings.volume = e.target.value / 100; saveSettings(); syncSettingsUI();
  });
  $('steerRange').addEventListener('input', function (e) {
    settings.steerSens = e.target.value / 100; saveSettings(); syncSettingsUI();
  });
  $('camRange').addEventListener('input', function (e) {
    settings.camDist = e.target.value / 100; saveSettings(); syncSettingsUI();
  });

  setMenuLighting(true);
  buildCityPicker();
  applyQuality();
  applyLanguage();
  syncSettingsUI();
  pickCar(); resetCar();
  updateMode(); updatePrompt();
  camPos.set(car.x - Math.sin(car.heading)*9.5, car.y + 4.25, car.z + Math.cos(car.heading)*9.5);
  requestAnimationFrame(frame);
  selectCity('oldham');
  if(location.search==='?review-test' && ['127.0.0.1','localhost'].includes(location.hostname)) window.driveReviewState=()=>({x:car.x,z:car.z,y:car.y,heading:car.heading,speed:drive.speed,gear:drive.gear,engine:drive.engineOn,quality:settings.quality,mode:isAuto()?'auto':'manual',world:city.id,buffer:renderer.getDrawingBufferSize(new THREE.Vector2()).toArray(),view:cameraMode,road:city.nav&&city.nav.road(car.x,car.z),clutch:input.clutch,brake:input.brake,hand:input.handbrake,throttle:input.throttle,rpm:drive.rpm,sample:city.sample&&city.sample(car.x,car.z),route,waypoint,triangles:renderer.info.render.triangles,camera:camera.position.toArray()});
})();
