(() => {
  'use strict';

  const MAX_PHOTOS = 12;
  const MAX_ACTIVE_PHOTOS = 6;
  const PHOTO_DURATION_MS = 5200;
  const MAX_PARTICLES = 1500;
  const IS_MOBILE = window.innerWidth <= 768;

  // =========================================================
  // 工具函数
  // =========================================================
  const rand = (min, max) => Math.random() * (max - min) + min;
  const clamp = (val, min, max) => Math.max(min, Math.min(max, val));

  // E 版：生成 12 角微修清晰烟花轮廓 + 同步暖金星光发光描边（maskUrl + outlineSrc）
  function createFireworkStarburstStyle(spikes = 12, glowRgb = '255, 222, 148') {
    const cx = 100;
    const cy = 100;
    const verts = [];
    const totalPts = spikes * 2;
    const phase = rand(0, Math.PI * 2);

    for (let i = 0; i < totalPts; i++) {
      const isOuter = i % 2 === 0;
      const baseAngle = phase + (Math.PI * 2 * i) / totalPts;
      const angle = baseAngle + rand(-0.08, 0.08);
      const radius = isOuter ? rand(86, 95) : rand(69, 76);
      verts.push({
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius
      });
    }

    // 短控制点微修圆角（cornerRound = 0.15）：保留利落烟花尖角的同时去掉尖锐生硬感
    const cornerRound = 0.15;
    const n = verts.length;
    let d = '';
    for (let i = 0; i < n; i++) {
      const prev = verts[(i - 1 + n) % n];
      const curr = verts[i];
      const next = verts[(i + 1) % n];
      const p1x = curr.x + (prev.x - curr.x) * cornerRound;
      const p1y = curr.y + (prev.y - curr.y) * cornerRound;
      const p2x = curr.x + (next.x - curr.x) * cornerRound;
      const p2y = curr.y + (next.y - curr.y) * cornerRound;
      d += i === 0
        ? `M ${p1x.toFixed(1)},${p1y.toFixed(1)}`
        : ` L ${p1x.toFixed(1)},${p1y.toFixed(1)}`;
      d += ` Q ${curr.x.toFixed(1)},${curr.y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
    }
    d += ' Z';

    const maskSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" preserveAspectRatio="none"><defs><filter id="b" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="1.2"/></filter></defs><path d="${d}" fill="white" filter="url(#b)"/></svg>`;
    const outlineSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" preserveAspectRatio="none"><defs><filter id="g" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.4" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><path d="${d}" fill="none" stroke="rgba(${glowRgb}, 0.9)" stroke-width="1.6" filter="url(#g)"/></svg>`;

    return {
      maskUrl: `url('data:image/svg+xml;charset=utf-8,${encodeURIComponent(maskSvg)}')`,
      outlineSrc: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(outlineSvg)}`
    };
  }

  function hslToRgb(h, s, l) {
    const sn = s / 100;
    const ln = l / 100;
    const c = (1 - Math.abs(2 * ln - 1)) * sn;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = ln - c / 2;
    let r = 0, g = 0, b = 0;

    if (h < 60) { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }

    return `${Math.round((r + m) * 255)}, ${Math.round((g + m) * 255)}, ${Math.round((b + m) * 255)}`;
  }

  // 高级电影感元旦烟花色板（去廉价高饱和霓虹，采用香槟金/玫瑰金/珍珠银/琥珀/暮紫/冰蓝）
  const FIREWORK_PALETTES = [
    { name: 'champagneGold', hue: 40, sat: 82, light: 74, shiftHue: 28 },
    { name: 'roseGold', hue: 344, sat: 76, light: 74, shiftHue: 42 },
    { name: 'pearlSilver', hue: 215, sat: 36, light: 86, shiftHue: 44 },
    { name: 'warmAmber', hue: 30, sat: 88, light: 68, shiftHue: 46 },
    { name: 'royalAmethyst', hue: 274, sat: 68, light: 74, shiftHue: 340 },
    { name: 'glacierBlue', hue: 198, sat: 74, light: 74, shiftHue: 44 },
    { name: 'crimsonGold', hue: 354, sat: 82, light: 66, shiftHue: 38 }
  ];

  // =========================================================
  // 1. 真实录音采样 + 中式升空鸣叫 混合烟花音效引擎
  //    - 爆炸声 & 散开星雨声：100% 真实室外礼花录音 (sounds/*.mp3)
  //    - 升空鸣叫声：真实出筒录音 + 与升空时长精准同步的柔和气动哨音
  //    - 兼容 http:// (Web Audio API 立体声+音高变化) 与 file:// (HTMLAudio)
  // =========================================================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.masterGain = null;
      this.compressor = null;
      this.pinkNoiseBuffer = null;
      this.buffers = {
        lift: [],
        burst: [],
        crackle: []
      };
      this.samplePaths = {
        lift: ['sounds/lift1.mp3', 'sounds/lift2.mp3', 'sounds/lift3.mp3'],
        burst: [
          'sounds/burst1.mp3',
          'sounds/burst2.mp3',
          'sounds/explosion0.mp3',
          'sounds/explosion1.mp3',
          'sounds/explosion2.mp3',
          'sounds/burst_sm1.mp3',
          'sounds/burst_sm2.mp3'
        ],
        crackle: ['sounds/crackle1.mp3', 'sounds/crackle_sm1.mp3']
      };
      this._loadingStarted = false;
      this._useHtmlAudioFallback = window.location.protocol === 'file:';
    }

    init() {
      if (this.ctx) return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 20;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.006;
      this.compressor.release.value = 0.22;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.92;

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.pinkNoiseBuffer = this._createPinkNoiseBuffer(2.5);

      if (!this._loadingStarted && !this._useHtmlAudioFallback) {
        this._loadingStarted = true;
        this._preloadAllSamples();
      }
    }

    async _preloadAllSamples() {
      const categories = Object.keys(this.samplePaths);
      for (const cat of categories) {
        const paths = this.samplePaths[cat];
        await Promise.all(paths.map(async (url) => {
          try {
            const resp = await fetch(url);
            if (!resp.ok) return;
            const arrBuf = await resp.arrayBuffer();
            const audioBuf = await this.ctx.decodeAudioData(arrBuf);
            this.buffers[cat].push(audioBuf);
          } catch (_) {
            // 单个文件加载失败时静默跳过，自动降级
          }
        }));
      }
    }

    unlock() {
      if (!this.enabled) return;
      this.init();
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    setEnabled(flag) {
      this.enabled = flag;
      if (flag) {
        this.unlock();
      }
    }

    _createPinkNoiseBuffer(durationSec) {
      const length = Math.floor(this.ctx.sampleRate * durationSec);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
      return buffer;
    }

    _createPanner(pan) {
      if (this.ctx && this.ctx.createStereoPanner) {
        const panner = this.ctx.createStereoPanner();
        panner.pan.value = clamp(pan, -0.75, 0.75);
        return panner;
      }
      return this.ctx.createGain();
    }

    _playSample(category, { volume = 0.8, pan = 0, rateMin = 0.9, rateMax = 1.1, delaySec = 0 } = {}) {
      const list = this.buffers[category];
      if (this.ctx && this.ctx.state === 'running' && list && list.length > 0) {
        const buffer = list[Math.floor(Math.random() * list.length)];
        const src = this.ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = rand(rateMin, rateMax);

        const gain = this.ctx.createGain();
        gain.gain.value = volume;

        const panner = this._createPanner(pan);
        src.connect(gain);
        gain.connect(panner);
        panner.connect(this.compressor);

        src.start(this.ctx.currentTime + delaySec);
        return true;
      }

      // file:// 直接双击打开时的 HTMLAudio 兜底播放
      const paths = this.samplePaths[category];
      if (paths && paths.length > 0) {
        const url = paths[Math.floor(Math.random() * paths.length)];
        const playNow = () => {
          const audio = new Audio(url);
          audio.volume = clamp(volume, 0, 1);
          audio.playbackRate = rand(rateMin, rateMax);
          audio.play().catch(() => {});
        };
        if (delaySec > 0) {
          setTimeout(playNow, delaySec * 1000);
        } else {
          playNow();
        }
        return true;
      }
      return false;
    }

    /**
     * 传统中式烟花慢速升空音效：
     * 1. 真实出筒录音 (lift1~3.mp3)
     * 2. 伴随整个升空过程的“鸣”叫气动哨音（由低到高拉升，临近顶点渐弱收尾）
     */
    playLaunch(pan = 0, durationSec = 1.45) {
      if (!this.enabled) return;
      this.unlock();

      // 1. 真实礼花出筒闷响
      this._playSample('lift', {
        volume: 0.42,
        pan,
        rateMin: 0.86,
        rateMax: 1.04
      });

      // 2. 中式烟花升空“咻——呜——”鸣叫哨音（柔和气动感，与升空时长精准同步）
      if (!this.ctx || this.ctx.state !== 'running') return;

      const now = this.ctx.currentTime;
      const dur = clamp(durationSec * 0.92, 1.0, 2.3);
      const panner = this._createPanner(pan);
      panner.connect(this.compressor);

      // 柔化滤波，避免哨音刺耳
      const whistleFilter = this.ctx.createBiquadFilter();
      whistleFilter.type = 'bandpass';
      whistleFilter.frequency.setValueAtTime(1600, now);
      whistleFilter.frequency.exponentialRampToValueAtTime(2800, now + dur * 0.72);
      whistleFilter.frequency.exponentialRampToValueAtTime(1400, now + dur);
      whistleFilter.Q.value = 1.1;

      const whistleBus = this.ctx.createGain();
      whistleBus.gain.setValueAtTime(0.001, now);
      whistleBus.gain.linearRampToValueAtTime(0.085, now + 0.14);
      whistleBus.gain.setValueAtTime(0.08, now + dur * 0.65);
      whistleBus.gain.exponentialRampToValueAtTime(0.001, now + dur);

      whistleBus.connect(whistleFilter);
      whistleFilter.connect(panner);

      // 主鸣音正弦波（带微弱气流颤音 LFO，模仿竹笛/药柱啸叫）
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      const baseFreq = rand(680, 920);
      const peakFreq = rand(1850, 2450);
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(peakFreq, now + dur * 0.72);
      // 临近最高点减速时的多普勒微微下坠
      osc.frequency.exponentialRampToValueAtTime(peakFreq * 0.62, now + dur);

      const lfo = this.ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(rand(22, 34), now);
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.setValueAtTime(rand(28, 52), now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      // 伴随的细微推进气流嘶嘶声（粉红噪声）
      const airSrc = this.ctx.createBufferSource();
      airSrc.buffer = this.pinkNoiseBuffer;
      const airGain = this.ctx.createGain();
      airGain.gain.value = 0.28;

      osc.connect(whistleBus);
      airSrc.connect(airGain);
      airGain.connect(whistleBus);

      lfo.start(now);
      osc.start(now);
      airSrc.start(now, rand(0, 0.8), dur + 0.05);

      lfo.stop(now + dur + 0.04);
      osc.stop(now + dur + 0.04);
    }

    /**
     * 真实室外中式礼花爆炸 + 散开星雨声：
     * - 普通发：单层真实爆炸录音 + 散开星雨，留出动态余量
     * - 第一发 / 最后一发 (isGrand)：双层大礼花爆炸录音叠加（略微低沉降调 + 立体声展宽）+ 左右双侧星雨，更响更宏大
     */
    playExplosion(pan = 0, scale = 1.0, isGrand = false) {
      if (!this.enabled) return;
      this.unlock();

      const size = clamp(scale, 0.85, 1.45);

      if (isGrand) {
        // 第一发 / 最后一发：双层大爆炸叠放，厚重响亮、声场更宽广
        this._playSample('burst', {
          volume: 1.0,
          pan: clamp(pan - 0.12, -0.75, 0.75),
          rateMin: 0.78,
          rateMax: 0.9
        });
        this._playSample('burst', {
          volume: 0.82,
          pan: clamp(pan + 0.14, -0.75, 0.75),
          rateMin: 0.86,
          rateMax: 0.98,
          delaySec: 0.022
        });

        // 左右双侧散开星雨声，伴随超大礼花漫天垂落
        this._playSample('crackle', {
          volume: 0.56,
          pan: clamp(pan - 0.25, -0.75, 0.75),
          rateMin: 0.88,
          rateMax: 1.04,
          delaySec: rand(0.16, 0.28)
        });
        this._playSample('crackle', {
          volume: 0.48,
          pan: clamp(pan + 0.25, -0.75, 0.75),
          rateMin: 0.94,
          rateMax: 1.1,
          delaySec: rand(0.28, 0.42)
        });
        return;
      }

      // 普通发：自然清脆，与开场/压轴拉开响度层次
      this._playSample('burst', {
        volume: clamp(0.62 * size, 0.45, 0.76),
        pan,
        rateMin: 0.9,
        rateMax: 1.08
      });

      if (Math.random() < 0.82) {
        this._playSample('crackle', {
          volume: clamp(0.3 * size, 0.2, 0.4),
          pan: clamp(pan + rand(-0.18, 0.18), -0.75, 0.75),
          rateMin: 0.92,
          rateMax: 1.12,
          delaySec: rand(0.16, 0.34)
        });
      }
    }
  }

  // =========================================================
  // 2. Canvas 2D 烟花粒子物理引擎
  // =========================================================
  class FireworkEngine {
    constructor(canvas, soundEngine, onExplode) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.sound = soundEngine;
      this.onExplode = onExplode;

      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.stars = [];
      this.bokehOrbs = [];
      this.shootingStars = [];
      this.smokeClouds = [];
      this.rockets = [];
      this.particles = [];
      this.photoParticles = [];
      this.flashes = [];
      this.delayedBursts = [];
      this.time = 0;
      this.nextMeteorFrames = Math.floor(rand(140, 320));

      this._resize();
      window.addEventListener('resize', () => this._resize());
      this._loop = this._loop.bind(this);
      requestAnimationFrame(this._loop);
    }

    _resize() {
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      this._initStars();
      this._initBokehOrbs();
    }

    _initBokehOrbs() {
      // 元旦跨年氛围：柔和漂浮的香槟金与玫瑰金失焦光斑（Bokeh），梦幻轻盈不生硬
      const count = clamp(Math.floor(this.width / 85), 14, 24);
      const colors = [
        [255, 214, 138], // 香槟金
        [255, 178, 130], // 暖琥珀
        [244, 152, 184], // 玫瑰金
        [186, 206, 255]  // 冰星蓝
      ];
      this.bokehOrbs = Array.from({ length: count }, () => {
        const rgb = colors[Math.floor(Math.random() * colors.length)];
        return {
          x: Math.random() * this.width,
          y: Math.random() * this.height,
          r: rand(16, 52),
          speedY: rand(0.08, 0.24),
          driftPhase: rand(0, Math.PI * 2),
          driftSpeed: rand(0.004, 0.011),
          pulsePhase: rand(0, Math.PI * 2),
          baseAlpha: rand(0.012, 0.036),
          rgb
        };
      });
    }

    _drawNewYearAtmosphere(ctx) {
      const w = this.width;
      const h = this.height;
      const t = this.time;

      // 1. 流动的极光星云薄纱（2 条缓慢呼吸起伏的柔和光带）
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const auroraX1 = w * (0.32 + 0.07 * Math.sin(t * 0.004));
      const auroraY1 = h * (0.26 + 0.03 * Math.cos(t * 0.003));
      const aura1 = ctx.createRadialGradient(auroraX1, auroraY1, 10, auroraX1, auroraY1, w * 0.42);
      aura1.addColorStop(0, 'rgba(92, 76, 185, 0.018)');
      aura1.addColorStop(0.5, 'rgba(140, 70, 130, 0.01)');
      aura1.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = aura1;
      ctx.fillRect(0, 0, w, h * 0.75);

      const auroraX2 = w * (0.68 + 0.06 * Math.cos(t * 0.0035));
      const auroraY2 = h * (0.34 + 0.03 * Math.sin(t * 0.0045));
      const aura2 = ctx.createRadialGradient(auroraX2, auroraY2, 10, auroraX2, auroraY2, w * 0.38);
      aura2.addColorStop(0, 'rgba(220, 160, 96, 0.015)');
      aura2.addColorStop(0.5, 'rgba(150, 78, 118, 0.008)');
      aura2.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = aura2;
      ctx.fillRect(0, 0, w, h * 0.8);
      ctx.restore();

      // 2. 右上角朦胧新月与柔和银金月晕
      const moonX = w * 0.84;
      const moonY = Math.max(78, h * 0.15);
      const moonR = clamp(Math.min(w, h) * 0.024, 15, 24);

      const moonHalo = ctx.createRadialGradient(moonX, moonY, moonR * 0.3, moonX, moonY, moonR * 4.8);
      moonHalo.addColorStop(0, 'rgba(255, 244, 214, 0.16)');
      moonHalo.addColorStop(0.32, 'rgba(242, 212, 168, 0.048)');
      moonHalo.addColorStop(1, 'rgba(242, 212, 168, 0)');
      ctx.fillStyle = moonHalo;
      ctx.beginPath();
      ctx.arc(moonX, moonY, moonR * 4.8, 0, Math.PI * 2);
      ctx.fill();

      // 纤细新月本体
      ctx.save();
      ctx.beginPath();
      ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 246, 224, 0.84)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(moonX - moonR * 0.38, moonY - moonR * 0.18, moonR * 0.92, 0, Math.PI * 2);
      ctx.fillStyle = '#02030a';
      ctx.fill();
      ctx.restore();

      // 3. 底部极克制的暗夜暖霞微光（保持夜空深邃，不抢烟花光亮）
      const mist = ctx.createLinearGradient(0, h * 0.72, 0, h);
      mist.addColorStop(0, 'rgba(6, 7, 18, 0)');
      mist.addColorStop(0.65, 'rgba(42, 22, 46, 0.045)');
      mist.addColorStop(1, 'rgba(130, 88, 56, 0.065)');
      ctx.fillStyle = mist;
      ctx.fillRect(0, h * 0.72, w, h * 0.28);

      // 4. 缓缓升腾的失焦香槟光斑（Bokeh）
      for (let i = 0; i < this.bokehOrbs.length; i++) {
        const b = this.bokehOrbs[i];
        b.y -= b.speedY;
        b.driftPhase += b.driftSpeed;
        b.pulsePhase += 0.018;
        b.x += Math.sin(b.driftPhase) * 0.18;

        if (b.y < -b.r * 1.5) {
          b.y = h + b.r * 1.2;
          b.x = Math.random() * w;
        }

        const a = b.baseAlpha * (0.7 + 0.3 * Math.sin(b.pulsePhase));
        const grad = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
        grad.addColorStop(0, `rgba(${b.rgb[0]}, ${b.rgb[1]}, ${b.rgb[2]}, ${(a * 1.25).toFixed(4)})`);
        grad.addColorStop(0.55, `rgba(${b.rgb[0]}, ${b.rgb[1]}, ${b.rgb[2]}, ${(a * 0.45).toFixed(4)})`);
        grad.addColorStop(1, `rgba(${b.rgb[0]}, ${b.rgb[1]}, ${b.rgb[2]}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. 偶发跨年许愿流星
      this.nextMeteorFrames -= 1;
      if (this.nextMeteorFrames <= 0) {
        this.nextMeteorFrames = Math.floor(rand(260, 520));
        const startX = rand(w * 0.15, w * 0.85);
        const startY = rand(h * 0.05, h * 0.28);
        const dir = startX > w * 0.5 ? -1 : 1;
        this.shootingStars.push({
          x: startX,
          y: startY,
          vx: dir * rand(7.5, 11.5),
          vy: rand(2.8, 4.8),
          len: rand(75, 130),
          life: 1
        });
      }

      for (let i = this.shootingStars.length - 1; i >= 0; i--) {
        const m = this.shootingStars[i];
        m.x += m.vx;
        m.y += m.vy;
        m.life -= 0.028;
        if (m.life <= 0) {
          this.shootingStars.splice(i, 1);
          continue;
        }
        const spd = Math.hypot(m.vx, m.vy);
        const tailX = m.x - (m.vx / spd) * m.len * m.life;
        const tailY = m.y - (m.vy / spd) * m.len * m.life;
        const grad = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
        grad.addColorStop(0, `rgba(255, 250, 235, ${(m.life * 0.88).toFixed(3)})`);
        grad.addColorStop(0.35, `rgba(255, 224, 170, ${(m.life * 0.35).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(255, 224, 170, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(tailX, tailY);
        ctx.stroke();
      }
    }

    _initStars() {
      const count = Math.floor((this.width * this.height) / 13500);
      const starCount = clamp(count, 75, 165);
      this.stars = Array.from({ length: starCount }, (_, idx) => ({
        x: Math.random() * this.width,
        y: Math.random() * this.height * 0.78,
        r: rand(0.5, 1.65),
        alpha: rand(0.25, 0.88),
        phase: rand(0, Math.PI * 2),
        speed: rand(0.008, 0.024),
        isDiamond: idx < 12 // 12 颗精选亮星绘制精致四芒星光
      }));
    }

    launch(targetX, targetY, photoData = null, options = {}) {
      const isGrand = Boolean(options.isGrand);
      const isFinale = Boolean(options.isFinale);
      const tx = clamp(targetX, 40, this.width - 40);
      const ty = clamp(targetY, 50, this.height * 0.74);
      const startX = clamp(tx + rand(-75, 75), 50, this.width - 50);
      const startY = this.height + 10;

      const palette = isFinale
        ? FIREWORK_PALETTES[6] // 压轴：瑰红鎏金
        : (isGrand ? FIREWORK_PALETTES[0] : FIREWORK_PALETTES[Math.floor(Math.random() * FIREWORK_PALETTES.length)]);
      const hue = (palette.hue + rand(-6, 6) + 360) % 360;
      const shiftHue = (palette.shiftHue + rand(-8, 8) + 360) % 360;
      const styles = ['kamuro', 'colorShiftPeony', 'tiltedRing', 'chrysanthemum3D'];
      const style = isGrand ? 'grandBloom' : styles[Math.floor(Math.random() * styles.length)];

      // 传统中式礼花弹慢速优雅升空：真实重力抛体减速，到达顶点停顿一刹那后盛大绽放
      const riseHeight = Math.max(180, startY - ty);
      const gravity = 0.064;
      // 约 96~142 帧（1.6 ~ 2.35 秒），更从容悠长地划破夜空
      const flightFrames = clamp(Math.sqrt((2 * riseHeight) / gravity) * rand(0.96, 1.08), 96, 142);
      const vx = (tx - startX) / flightFrames;
      const vy = (-riseHeight - 0.5 * gravity * flightFrames * flightFrames) / flightFrames;

      this.rockets.push({
        x: startX,
        y: startY,
        prevX: startX,
        prevY: startY,
        tx,
        ty,
        vx,
        vy,
        gravity,
        age: 0,
        maxFrames: flightFrames,
        hue,
        shiftHue,
        sat: palette.sat,
        light: palette.light,
        style,
        isGrand,
        isFinale,
        photoData,
        history: [{ x: startX, y: startY }]
      });

      const pan = (startX / this.width) * 1.4 - 0.7;
      this.sound.playLaunch(pan, flightFrames / 60);
    }

    // 3D 球面均匀分布采样（黄金螺旋 Fibonacci Sphere + 细微自然扰动）
    _sampleSphere3D(index, total) {
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const y = 1 - ((index + 0.5) / total) * 2;
      const radius = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * index + rand(-0.18, 0.18);
      const jitter = rand(0.92, 1.08);
      return {
        dx: Math.cos(theta) * radius * jitter,
        dy: y * jitter,
        dz: Math.sin(theta) * radius * jitter
      };
    }

    _explode(rocket) {
      const { tx: x, ty: y, hue, shiftHue, sat, light, style, isGrand, photoData } = rocket;
      const pan = (x / this.width) * 1.5 - 0.75;
      const scale = isGrand ? 1.42 : (style === 'kamuro' ? 1.15 : rand(0.92, 1.12));

      // 播放真实礼花爆炸与散开声（第一发与最后一发双层更响）
      this.sound.playExplosion(pan, scale, isGrand);

      // 多层柔和大气散射闪光（在深邃黑夜中瞬间点亮周围夜空与前序薄雾）
      this.flashes.push({
        x,
        y,
        radius: isGrand ? rand(380, 480) : rand(190, 260),
        alpha: isGrand ? 0.62 : 0.42,
        hue
      });

      // 摄影级高空残余烟雾：缓慢飘散，并在后续烟花绽放时被近距离光芒短暂照亮
      const puffCount = isGrand ? 3 : 2;
      for (let i = 0; i < puffCount; i++) {
        this.smokeClouds.push({
          x: x + rand(-45, 45),
          y: y + rand(-30, 30),
          vx: rand(-0.12, 0.12),
          vy: rand(-0.22, -0.08),
          radius: isGrand ? rand(105, 165) : rand(70, 120),
          grow: rand(0.18, 0.35),
          life: 1,
          decay: rand(0.0018, 0.0028)
        });
      }
      if (this.smokeClouds.length > 26) {
        this.smokeClouds.splice(0, this.smokeClouds.length - 26);
      }

      const available = Math.max(90, MAX_PARTICLES - this.particles.length);
      const count = isGrand
        ? Math.min(available, 270)
        : Math.min(available, style === 'kamuro' ? 135 : 115);

      if (style === 'grandBloom') {
        // 第一发 & 最后一发：电影级三层巨幕锦冠 + 倾斜3D星环 + 外圈二次子母星爆
        const coreCount = Math.floor(count * 0.24);
        const ringCount = Math.floor(count * 0.24);
        const canopyCount = count - coreCount - ringCount;

        // 1. 中心珍珠白炽 3D 星核
        for (let i = 0; i < coreCount; i++) {
          const { dx, dy, dz } = this._sampleSphere3D(i, coreCount);
          const spd = rand(3.6, 5.2);
          this._spawnParticle(x, y, dx * spd, dy * spd, dz, 44, 72, 86, {
            gravity: 0.042,
            drag: 0.968,
            decay: rand(0.011, 0.016),
            size: rand(2.0, 2.8),
            trailLen: 6,
            strobe: true,
            coreWhite: true
          });
        }

        // 2. 倾斜 3D 香槟玫瑰星环
        const tiltX = rand(0.35, 0.72);
        const tiltZ = rand(-0.6, 0.6);
        for (let i = 0; i < ringCount; i++) {
          const a = (Math.PI * 2 * i) / ringCount;
          const rx = Math.cos(a);
          const ry = Math.sin(a) * Math.cos(tiltX);
          const rz = Math.sin(a) * Math.sin(tiltX);
          const vx0 = rx * Math.cos(tiltZ) - ry * Math.sin(tiltZ);
          const vy0 = rx * Math.sin(tiltZ) + ry * Math.cos(tiltZ);
          const spd = rand(8.4, 9.6);
          this._spawnParticle(x, y, vx0 * spd, vy0 * spd, rz, shiftHue, 80, 76, {
            gravity: 0.046,
            drag: 0.966,
            decay: rand(0.009, 0.013),
            size: rand(2.2, 3.0),
            trailLen: 7,
            strobe: true,
            coreWhite: true
          });
        }

        // 3. 外层超广角鎏金锦冠垂柳（长曝光丝滑金丝）
        for (let i = 0; i < canopyCount; i++) {
          const { dx, dy, dz } = this._sampleSphere3D(i, canopyCount);
          const spd = rand(10.5, 14.8);
          this._spawnParticle(x, y, dx * spd, dy * spd, dz, hue, sat, light, {
            shiftHue: 36,
            gravity: 0.072,
            drag: 0.964,
            decay: rand(0.0065, 0.0105),
            size: rand(2.0, 3.2),
            trailLen: 9,
            strobe: true,
            coreWhite: true,
            shedSparks: true
          });
        }

        // 4. 延迟二次外圈“子母星爆”（约 460ms 后在巨幕外围绽放 5 朵精致小银花）
        const subCount = 5;
        for (let s = 0; s < subCount; s++) {
          const angle = (Math.PI * 2 * s) / subCount + rand(-0.25, 0.25);
          const dist = rand(145, 210);
          this.delayedBursts.push({
            x: x + Math.cos(angle) * dist,
            y: y + Math.sin(angle) * dist * 0.78 + 25,
            hue: s % 2 === 0 ? 44 : shiftHue,
            framesLeft: Math.floor(rand(24, 38))
          });
        }
      } else if (style === 'kamuro') {
        // 鎏金锦冠垂柳：极长丝滑垂落金线 + 尾段钻石频闪
        for (let i = 0; i < count; i++) {
          const { dx, dy, dz } = this._sampleSphere3D(i, count);
          const spd = rand(5.2, 8.8);
          this._spawnParticle(x, y, dx * spd, dy * spd, dz, 40 + rand(-5, 6), 80, 74, {
            shiftHue: 28,
            gravity: 0.078,
            drag: 0.965,
            decay: rand(0.007, 0.0115),
            size: rand(1.8, 2.7),
            trailLen: 9,
            strobe: true,
            coreWhite: true,
            shedSparks: i % 3 === 0
          });
        }
      } else if (style === 'tiltedRing') {
        // 倾斜 3D 优雅星环 + 内部星尘花蕊
        const ringCount = Math.floor(count * 0.56);
        const coreCount = count - ringCount;
        const tiltX = rand(0.4, 0.95);
        const tiltZ = rand(-0.7, 0.7);

        for (let i = 0; i < ringCount; i++) {
          const a = (Math.PI * 2 * i) / ringCount;
          const rx = Math.cos(a);
          const ry = Math.sin(a) * Math.cos(tiltX);
          const rz = Math.sin(a) * Math.sin(tiltX);
          const vx0 = rx * Math.cos(tiltZ) - ry * Math.sin(tiltZ);
          const vy0 = rx * Math.sin(tiltZ) + ry * Math.cos(tiltZ);
          const spd = rand(6.4, 7.6);
          this._spawnParticle(x, y, vx0 * spd, vy0 * spd, rz, hue, sat, light, {
            shiftHue,
            gravity: 0.045,
            drag: 0.964,
            decay: rand(0.0095, 0.0145),
            size: rand(2.0, 2.8),
            trailLen: 7,
            strobe: true,
            coreWhite: true
          });
        }

        for (let i = 0; i < coreCount; i++) {
          const { dx, dy, dz } = this._sampleSphere3D(i, coreCount);
          const spd = rand(2.4, 4.4);
          this._spawnParticle(x, y, dx * spd, dy * spd, dz, shiftHue, 74, 80, {
            gravity: 0.048,
            drag: 0.962,
            decay: rand(0.012, 0.018),
            size: rand(1.6, 2.4),
            trailLen: 5,
            strobe: true,
            coreWhite: true
          });
        }
      } else if (style === 'colorShiftPeony') {
        // 中途变色牡丹：白炽点燃 → 宝石主色 → 尾端华丽变色为香槟金星
        for (let i = 0; i < count; i++) {
          const { dx, dy, dz } = this._sampleSphere3D(i, count);
          const spd = rand(5.4, 8.6);
          this._spawnParticle(x, y, dx * spd, dy * spd, dz, hue, sat, light, {
            shiftHue,
            gravity: 0.056,
            drag: 0.962,
            decay: rand(0.0095, 0.0145),
            size: rand(1.9, 2.8),
            trailLen: 7,
            strobe: i % 2 === 0,
            coreWhite: true
          });
        }
      } else {
        // 3D 球面璀璨菊花礼花
        for (let i = 0; i < count; i++) {
          const { dx, dy, dz } = this._sampleSphere3D(i, count);
          const spd = rand(4.8, 8.4);
          this._spawnParticle(x, y, dx * spd, dy * spd, dz, (hue + rand(-10, 10) + 360) % 360, sat, light, {
            shiftHue: 38,
            gravity: 0.058,
            drag: 0.963,
            decay: rand(0.0095, 0.015),
            size: rand(1.8, 2.7),
            trailLen: 8,
            strobe: Math.random() < 0.45,
            coreWhite: true
          });
        }
      }

      // 回调：在爆炸瞬间点亮弹出对应照片
      if (this.onExplode) {
        this.onExplode({
          x,
          y,
          hue,
          isGrand,
          isFinale: rocket.isFinale,
          rgb: hslToRgb(hue, sat, Math.min(light + 8, 80)),
          photoData
        });
      }
    }

    /**
     * 照片烟花粒子系统（混合演变核心）：
     * - phase 'form' (0 ~ 1.15s)：采样自照片真实像素颜色的星火粒子从爆炸中心呈烟花状绽放并精准落位到照片像素位置
     * - phase 'dissolve' (3.5s ~ 5.2s)：照片关灯瞬间，在原像素位置重新化作彩色与暖金余烬星尘，随重力垂落闪烁熄灭
     */
    spawnPhotoFormBurst(originX, originY, targetCenterX, targetCenterY, boxW, boxH, rotRad, samples) {
      if (!samples || samples.length === 0) return;
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);

      // 防止连续狂点导致照片粒子过多影响帧率
      const cap = IS_MOBILE ? 520 : 1200;
      if (this.photoParticles.length > cap) {
        this.photoParticles.splice(0, this.photoParticles.length - cap);
      }

      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const lx = s.nx * boxW;
        const ly = s.ny * boxH;
        const tx = targetCenterX + lx * cosR - ly * sinR;
        const ty = targetCenterY + lx * sinR + ly * cosR;

        // 略微带一点自然烟花弧线偏移，让聚拢轨迹像真实礼花绽放
        const angle = Math.atan2(ty - originY, tx - originX) + rand(-0.28, 0.28);
        const kick = rand(18, 52);

        this.photoParticles.push({
          phase: 'form',
          sx: originX,
          sy: originY,
          cx: originX + Math.cos(angle) * kick + (tx - originX) * 0.45,
          cy: originY + Math.sin(angle) * kick + (ty - originY) * 0.45 - rand(12, 34),
          tx,
          ty,
          x: originX,
          y: originY,
          prevX: originX,
          prevY: originY,
          r: s.r,
          g: s.g,
          b: s.b,
          size: rand(1.4, 2.5),
          elapsed: 0,
          formDuration: rand(52, 68), // ~0.88s ~ 1.13s 聚拢落位
          fadeOutFrames: 18,
          strobePhase: rand(0, Math.PI * 2)
        });
      }
    }

    spawnPhotoDissolveBurst(centerX, centerY, boxW, boxH, rotRad, samples) {
      if (!samples || samples.length === 0) return;
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);

      const cap = IS_MOBILE ? 520 : 1200;
      if (this.photoParticles.length > cap) {
        this.photoParticles.splice(0, this.photoParticles.length - cap);
      }

      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const lx = s.nx * boxW;
        const ly = s.ny * boxH;
        // 微微上漂的关灯位置
        const px = centerX + lx * cosR - ly * sinR;
        const py = centerY - boxH * 0.025 + lx * sinR + ly * cosR;

        const outAngle = Math.atan2(ly, lx) + rand(-0.45, 0.45);
        const outSpeed = rand(0.35, 1.55);

        this.photoParticles.push({
          phase: 'dissolve',
          x: px,
          y: py,
          prevX: px,
          prevY: py,
          vx: Math.cos(outAngle) * outSpeed + rand(-0.25, 0.25),
          vy: Math.sin(outAngle) * outSpeed * 0.65 - rand(0.1, 0.6),
          gravity: rand(0.028, 0.056),
          drag: rand(0.974, 0.988),
          r: s.r,
          g: s.g,
          b: s.b,
          size: rand(1.4, 2.6),
          life: 1,
          decay: rand(0.0088, 0.0145), // ~1.2s ~ 1.85s 缓缓垂落熄灭
          delayFrames: Math.floor(rand(0, 14)),
          strobePhase: rand(0, Math.PI * 2)
        });
      }
    }

    _spawnMiniSubBurst(x, y, hue) {
      const count = 24;
      for (let i = 0; i < count; i++) {
        const { dx, dy, dz } = this._sampleSphere3D(i, count);
        const spd = rand(1.8, 3.8);
        this._spawnParticle(x, y, dx * spd, dy * spd, dz, hue, 78, 82, {
          gravity: 0.05,
          drag: 0.955,
          decay: rand(0.018, 0.028),
          size: rand(1.3, 2.0),
          trailLen: 5,
          strobe: true,
          coreWhite: true
        });
      }
      this.flashes.push({ x, y, radius: 75, alpha: 0.28, hue });
    }

    _spawnParticle(x, y, vx, vy, dz, hue, sat, light, opts = {}) {
      // 3D 深度缩放：朝向观众的粒子略大更亮，背向的略细更柔和
      const depthScale = clamp(1 + dz * 0.28, 0.72, 1.28);
      this.particles.push({
        x,
        y,
        vx,
        vy,
        hue,
        shiftHue: opts.shiftHue ?? hue,
        sat,
        light,
        alpha: 1,
        life: 1,
        gravity: opts.gravity ?? 0.058,
        drag: opts.drag ?? 0.962,
        decay: opts.decay ?? 0.012,
        size: (opts.size ?? rand(1.6, 2.6)) * depthScale,
        strobe: opts.strobe ?? false,
        strobePhase: rand(0, Math.PI * 2),
        coreWhite: opts.coreWhite ?? false,
        shedSparks: opts.shedSparks ?? false,
        trailLen: opts.trailLen ?? 6,
        history: [{ x, y }]
      });
    }

    _loop() {
      const ctx = this.ctx;
      this.time += 1;

      // 深邃墨黑夜空覆盖，最大化突出烟花爆炸与照片点亮的光芒对比
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(2, 3, 10, 0.24)';
      ctx.fillRect(0, 0, this.width, this.height);

      // 绘制元旦极光星云、新月、许愿流星、香槟光斑与水面动态倒影
      this._drawNewYearAtmosphere(ctx);

      // 绘制精致微闪烁星点（精选亮星绘制四芒钻石星光）
      for (let i = 0; i < this.stars.length; i++) {
        const s = this.stars[i];
        s.phase += s.speed;
        const twinkle = 0.45 + 0.55 * Math.sin(s.phase);
        const a = s.alpha * twinkle;
        ctx.fillStyle = `rgba(255, 244, 224, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();

        if (s.isDiamond && twinkle > 0.65) {
          const arm = s.r * (3.2 + twinkle * 2.4);
          ctx.strokeStyle = `rgba(255, 246, 226, ${(a * 0.55).toFixed(3)})`;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(s.x - arm, s.y);
          ctx.lineTo(s.x + arm, s.y);
          ctx.moveTo(s.x, s.y - arm);
          ctx.lineTo(s.x, s.y + arm);
          ctx.stroke();
        }
      }

      // 加法混合实现真实发光辉光
      ctx.globalCompositeOperation = 'lighter';

      // 绘制高空薄雾散射：平时极淡，附近有烟花爆炸闪光时会被真实照亮
      for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
        const sm = this.smokeClouds[i];
        sm.x += sm.vx;
        sm.y += sm.vy;
        sm.radius += sm.grow;
        sm.life -= sm.decay;
        if (sm.life <= 0) {
          this.smokeClouds.splice(i, 1);
          continue;
        }

        let litAlpha = 0.012 * sm.life;
        let litHue = 225;
        let litSat = 20;
        for (let fIdx = 0; fIdx < this.flashes.length; fIdx++) {
          const fl = this.flashes[fIdx];
          const dist = Math.hypot(fl.x - sm.x, fl.y - sm.y);
          const reach = fl.radius * 1.45;
          if (dist < reach) {
            const strength = (1 - dist / reach) * fl.alpha;
            if (strength * 0.28 > litAlpha) {
              litAlpha = strength * 0.26 * sm.life;
              litHue = fl.hue;
              litSat = 58;
            }
          }
        }

        if (litAlpha > 0.006) {
          const smGrad = ctx.createRadialGradient(sm.x, sm.y, 0, sm.x, sm.y, sm.radius);
          smGrad.addColorStop(0, `hsla(${litHue}, ${litSat}%, 64%, ${litAlpha.toFixed(4)})`);
          smGrad.addColorStop(0.55, `hsla(${litHue}, ${litSat}%, 48%, ${(litAlpha * 0.4).toFixed(4)})`);
          smGrad.addColorStop(1, `hsla(${litHue}, ${litSat}%, 40%, 0)`);
          ctx.fillStyle = smGrad;
          ctx.beginPath();
          ctx.arc(sm.x, sm.y, sm.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 绘制爆炸瞬间夜空闪光
      for (let i = this.flashes.length - 1; i >= 0; i--) {
        const f = this.flashes[i];
        const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius);
        grad.addColorStop(0, `hsla(${f.hue}, 95%, 80%, ${f.alpha})`);
        grad.addColorStop(1, `hsla(${f.hue}, 95%, 60%, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
        ctx.fill();
        f.alpha -= 0.032;
        if (f.alpha <= 0) this.flashes.splice(i, 1);
      }

      // 处理延迟二次子母星爆
      for (let i = this.delayedBursts.length - 1; i >= 0; i--) {
        const db = this.delayedBursts[i];
        db.framesLeft -= 1;
        if (db.framesLeft <= 0) {
          this._spawnMiniSubBurst(db.x, db.y, db.hue);
          this.delayedBursts.splice(i, 1);
        }
      }

      // 更新与绘制升空火箭（传统中式礼花慢速抛体升空 + 丝滑金芒长尾）
      for (let i = this.rockets.length - 1; i >= 0; i--) {
        const r = this.rockets[i];
        r.age += 1;
        r.x += r.vx;
        r.y += r.vy;
        r.vy += r.gravity;

        r.history.push({ x: r.x, y: r.y });
        if (r.history.length > 10) r.history.shift();

        // 升空洒下的细腻暖金余烬
        if (Math.random() < 0.72 && this.particles.length < MAX_PARTICLES) {
          this._spawnParticle(
            r.x + rand(-1.2, 1.2),
            r.y + 2,
            rand(-0.35, 0.35),
            rand(0.4, 1.3),
            0,
            rand(32, 46),
            85,
            76,
            {
              gravity: 0.03,
              drag: 0.94,
              decay: 0.048,
              size: rand(0.9, 1.6),
              trailLen: 3,
              strobe: false,
              coreWhite: false
            }
          );
        }

        // 绘制渐细丝滑升空光尾
        const hLen = r.history.length;
        for (let k = 1; k < hLen; k++) {
          const ratio = k / hLen;
          ctx.strokeStyle = `hsla(40, 92%, ${65 + ratio * 28}%, ${(ratio * 0.85).toFixed(3)})`;
          ctx.lineWidth = ratio * 2.8;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(r.history[k - 1].x, r.history[k - 1].y);
          ctx.lineTo(r.history[k].x, r.history[k].y);
          ctx.stroke();
        }

        // 白炽火芯与微光晕
        const tipGlow = ctx.createRadialGradient(r.x, r.y, 0, r.x, r.y, 10);
        tipGlow.addColorStop(0, 'rgba(255, 252, 235, 0.95)');
        tipGlow.addColorStop(0.4, 'rgba(255, 210, 130, 0.45)');
        tipGlow.addColorStop(1, 'rgba(255, 180, 90, 0)');
        ctx.fillStyle = tipGlow;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 10, 0, Math.PI * 2);
        ctx.fill();

        if (r.age >= r.maxFrames || r.vy >= 0.15) {
          r.tx = r.x;
          r.ty = r.y;
          this._explode(r);
          this.rockets.splice(i, 1);
        }
      }

      // 更新与绘制电影级长曝光多点渐细星火光轨
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.vx *= p.drag;
        p.vy *= p.drag;
        p.vy += p.gravity;
        p.x += p.vx;
        p.y += p.vy;
        p.life -= p.decay;

        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }

        p.history.push({ x: p.x, y: p.y });
        if (p.history.length > p.trailLen) {
          p.history.shift();
        }

        // 锦冠垂柳偶尔洒落微细星尘
        if (p.shedSparks && p.life > 0.35 && Math.random() < 0.08 && this.particles.length < MAX_PARTICLES) {
          this._spawnParticle(p.x, p.y, rand(-0.4, 0.4), rand(-0.2, 0.6), 0, 42, 85, 78, {
            gravity: 0.04,
            drag: 0.94,
            decay: 0.055,
            size: rand(0.7, 1.2),
            trailLen: 2,
            strobe: true,
            coreWhite: false
          });
        }

        // 黑体辐射光学演变：初爆白炽亮白 -> 绚丽主色 -> 尾端变色/余烬暖金
        let curHue = p.hue;
        let curSat = p.sat;
        let curLight = p.light;
        if (p.life > 0.84) {
          // 刚炸开的白炽高能阶段
          const hot = (p.life - 0.84) / 0.16;
          curSat = p.sat * (1 - hot * 0.72);
          curLight = p.light + (98 - p.light) * hot;
        } else if (p.life < 0.42 && p.shiftHue !== p.hue) {
          // 尾段丝滑过渡至第二色相（变色牡丹 / 锦冠冷却）
          const t = 1 - p.life / 0.42;
          curHue = p.hue + (p.shiftHue - p.hue) * t;
          curLight = p.light - t * 14;
        }

        // 钻石级尾段频闪（Strobe Glitter）
        let drawAlpha = Math.pow(p.life, 0.72);
        let strobeBoost = 1;
        if (p.strobe && p.life < 0.52) {
          p.strobePhase += 0.55;
          const flash = Math.sin(p.strobePhase);
          if (flash < 0.15) {
            drawAlpha *= 0.22;
          } else {
            strobeBoost = 1.35;
          }
        }

        // 绘制由细到粗的丝滑长曝光光轨
        const hLen = p.history.length;
        if (hLen >= 2) {
          for (let k = 1; k < hLen; k++) {
            const ratio = k / (hLen - 1);
            const segAlpha = clamp(drawAlpha * ratio * 0.92, 0, 1);
            ctx.strokeStyle = `hsla(${curHue}, ${curSat}%, ${curLight}%, ${segAlpha.toFixed(3)})`;
            ctx.lineWidth = Math.max(0.5, p.size * ratio);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(p.history[k - 1].x, p.history[k - 1].y);
            ctx.lineTo(p.history[k].x, p.history[k].y);
            ctx.stroke();
          }
        }

        // 星火前端光学 Bloom 泛光 + 白炽高亮光点（增强照片级通透锐利感）
        if (p.coreWhite && drawAlpha > 0.18) {
          if (drawAlpha > 0.36) {
            ctx.fillStyle = `hsla(${curHue}, ${curSat}%, ${Math.min(92, curLight + 12)}%, ${(drawAlpha * 0.22 * strobeBoost).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(p.x, p.y, Math.max(2.6, p.size * 2.1 * strobeBoost), 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = `rgba(255, 252, 240, ${clamp(drawAlpha * 0.96 * strobeBoost, 0, 1).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(0.85, p.size * 0.58 * strobeBoost), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 更新与绘制照片烟花混合演变粒子（聚拢开灯 + 关灯碎裂星尘垂落）
      for (let i = this.photoParticles.length - 1; i >= 0; i--) {
        const pp = this.photoParticles[i];

        if (pp.phase === 'form') {
          pp.elapsed += 1;
          const totalFrames = pp.formDuration + pp.fadeOutFrames;
          if (pp.elapsed >= totalFrames) {
            this.photoParticles.splice(i, 1);
            continue;
          }

          pp.prevX = pp.x;
          pp.prevY = pp.y;

          const u = Math.min(1, pp.elapsed / pp.formDuration);
          // 优雅的三次缓出贝塞尔曲线，星火从爆炸中心自然弧线展开并柔和刹车落位
          const e = 1 - Math.pow(1 - u, 3);
          const inv = 1 - e;
          pp.x = inv * inv * pp.sx + 2 * inv * e * pp.cx + e * e * pp.tx;
          pp.y = inv * inv * pp.sy + 2 * inv * e * pp.cy + e * e * pp.ty;

          let alpha = u < 0.15 ? (u / 0.15) : 1;
          if (pp.elapsed > pp.formDuration) {
            alpha = 1 - (pp.elapsed - pp.formDuration) / pp.fadeOutFrames;
          }

          // 初爆时偏白炽金，聚拢落位过程中显露照片真实像素色彩
          const hotMix = Math.max(0, 1 - u * 1.8);
          const cr = Math.round(pp.r + (255 - pp.r) * hotMix * 0.75);
          const cg = Math.round(pp.g + (242 - pp.g) * hotMix * 0.75);
          const cb = Math.round(pp.b + (205 - pp.b) * hotMix * 0.65);

          ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.85).toFixed(3)})`;
          ctx.lineWidth = pp.size;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(pp.prevX, pp.prevY);
          ctx.lineTo(pp.x, pp.y);
          ctx.stroke();

          ctx.fillStyle = `rgba(255, 252, 240, ${(alpha * 0.92).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pp.x, pp.y, pp.size * 0.55, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // dissolve 阶段：照片关灯后碎裂为彩色+暖金余烬星尘缓缓垂落
          if (pp.delayFrames > 0) {
            pp.delayFrames -= 1;
            continue;
          }

          pp.prevX = pp.x;
          pp.prevY = pp.y;
          pp.vx *= pp.drag;
          pp.vy *= pp.drag;
          pp.vy += pp.gravity;
          pp.x += pp.vx;
          pp.y += pp.vy;
          pp.life -= pp.decay;

          if (pp.life <= 0) {
            this.photoParticles.splice(i, 1);
            continue;
          }

          // 逐渐由照片原色冷却过渡到暖金余烬，尾端伴随细腻闪烁
          const emberMix = clamp(1 - pp.life * 1.15, 0, 0.78);
          const cr = Math.round(pp.r + (255 - pp.r) * emberMix);
          const cg = Math.round(pp.g + (196 - pp.g) * emberMix);
          const cb = Math.round(pp.b + (110 - pp.b) * emberMix);

          pp.strobePhase += 0.45;
          const twinkle = pp.life < 0.55 && Math.sin(pp.strobePhase) < 0.1 ? 0.25 : 1;
          const alpha = Math.pow(pp.life, 0.75) * twinkle;

          ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.88).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.7, pp.size * pp.life);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(pp.prevX, pp.prevY);
          ctx.lineTo(pp.x, pp.y);
          ctx.stroke();

          if (alpha > 0.25) {
            ctx.fillStyle = `rgba(255, 248, 224, ${(alpha * 0.75).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(pp.x, pp.y, Math.max(0.6, pp.size * 0.42 * pp.life), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      requestAnimationFrame(this._loop);
    }
  }

  // =========================================================
  // 2.5 前景景深微尘引擎（从照片前方飘过，增强电影空间景深）
  // =========================================================
  class ForegroundDustEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.motes = [];
      this._resize();
      window.addEventListener('resize', () => this._resize());
      this._loop = this._loop.bind(this);
      requestAnimationFrame(this._loop);
    }

    _resize() {
      this.w = window.innerWidth;
      this.h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.floor(this.w * dpr);
      this.canvas.height = Math.floor(this.h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const count = clamp(Math.floor(this.w / 75), 14, 24);
      this.motes = Array.from({ length: count }, () => ({
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        r: rand(1.2, 3.4),
        vx: rand(-0.18, 0.22),
        vy: rand(-0.32, -0.09),
        phase: rand(0, Math.PI * 2),
        alpha: rand(0.08, 0.24)
      }));
    }

    _loop() {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.w, this.h);

      for (let i = 0; i < this.motes.length; i++) {
        const m = this.motes[i];
        m.x += m.vx;
        m.y += m.vy;
        m.phase += 0.025;
        if (m.y < -12) {
          m.y = this.h + 10;
          m.x = Math.random() * this.w;
        }
        if (m.x < -12) m.x = this.w + 10;
        if (m.x > this.w + 12) m.x = -10;

        const a = m.alpha * (0.55 + 0.45 * Math.sin(m.phase));
        const g = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 2.4);
        g.addColorStop(0, `rgba(255, 232, 178, ${a.toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 210, 130, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }

      requestAnimationFrame(this._loop);
    }
  }

  // =========================================================
  // 3. 主应用控制器（照片管理 + 数量联动 + 开灯/关灯展示 + 寄语/BGM/自动隐身）
  // =========================================================
  class FireworksPhotoShowApp {
    constructor() {
      // DOM 引用
      this.canvas = document.getElementById('fireworksCanvas');
      this.foregroundDustCanvas = document.getElementById('foregroundDust');
      this.photoStage = document.getElementById('photoStage');
      this.finaleConstellation = document.getElementById('finaleConstellation');
      this.heroTitleOverlay = document.getElementById('heroTitleOverlay');
      this.heroTitleText = document.getElementById('heroTitleText');
      this.dragOverlay = document.getElementById('dragOverlay');
      this.welcomeCard = document.getElementById('welcomeCard');
      this.hudText = document.getElementById('hudText');
      this.statusDot = document.getElementById('statusDot');
      this.photoCountBadge = document.getElementById('photoCountBadge');
      this.fileInput = document.getElementById('fileInput');
      this.bgmInput = document.getElementById('bgmInput');
      this.photoDrawer = document.getElementById('photoDrawer');
      this.settingsDrawer = document.getElementById('settingsDrawer');
      this.photoGrid = document.getElementById('photoGrid');
      this.drawerSubtitle = document.getElementById('drawerSubtitle');
      this.clearAllBtn = document.getElementById('clearAllBtn');
      this.autoPlayBtn = document.getElementById('autoPlayBtn');
      this.autoPlayIcon = document.getElementById('autoPlayIcon');
      this.autoPlayLabel = document.getElementById('autoPlayLabel');
      this.soundBtn = document.getElementById('soundBtn');
      this.soundIcon = document.getElementById('soundIcon');
      this.soundLabel = document.getElementById('soundLabel');
      this.bgmBtn = document.getElementById('bgmBtn');
      this.bgmIcon = document.getElementById('bgmIcon');
      this.bgmLabel = document.getElementById('bgmLabel');
      this.bgmTrackName = document.getElementById('bgmTrackName');
      this.bgmVolumeSlider = document.getElementById('bgmVolumeSlider');
      this.titleInput = document.getElementById('titleInput');
      this.showTitleToggle = document.getElementById('showTitleToggle');
      this.fontStylePicker = document.getElementById('fontStylePicker');
      this.toastContainer = document.getElementById('toastContainer');

      // 核心状态
      this.photos = [];            // [{ id, url, name }] 最多 12 张
      this.roundQueue = [];        // 当前一轮要发射的照片队列，长度严格等于 photos.length
      this.launchedInRound = 0;    // 本轮已发射数量 (0 .. photos.length)
      this.totalLaunched = 0;      // 累计发射计数（用于确保第一发永远是超大开场礼花）
      this.roundCount = 1;         // 第几轮
      this.autoPlay = true;
      this.previewOnlyMode = false;
      this.autoTimer = null;
      this.finaleTimer = null;
      this.titleSpotlightTimer = null;
      this.uiIdleTimer = null;
      this.lastAutoX = null;
      this.dragCounter = 0;

      // 背景音乐状态
      this.bgmAudio = new Audio();
      this.bgmAudio.loop = true;
      this.bgmAudio.volume = 0.38;
      this.bgmUrl = null;
      this.bgmPlaying = false;

      // 引擎实例化
      this.sound = new SoundEngine();
      this.dustEngine = new ForegroundDustEngine(this.foregroundDustCanvas);
      this.engine = new FireworkEngine(this.canvas, this.sound, (info) => {
        if (info.photoData) {
          this.spawnLampPhoto(info);
        }
        if (info.isFinale && this.photos.length >= 2) {
          this._scheduleFinaleConstellation();
        }
      });

      this._restoreTitleSettings();
      this._bindEvents();
      this._updateUI();
    }

    _restoreTitleSettings() {
      const savedText = localStorage.getItem('fw_hero_title');
      const savedFont = localStorage.getItem('fw_hero_font') || 'font-serif';
      const savedShow = localStorage.getItem('fw_hero_show');

      const text = savedText !== null ? savedText : '2027 · HAPPY NEW YEAR';
      const show = savedShow !== null ? savedShow === 'true' : true;

      this.titleInput.value = text;
      this.showTitleToggle.checked = show;
      this._applyTitleText(text);
      this._applyTitleFont(savedFont);
      this._applyTitleVisibility(show);
    }

    _applyTitleText(text) {
      const clean = (text || '').trim() || '2027 · HAPPY NEW YEAR';
      this.heroTitleText.textContent = clean;
      try { localStorage.setItem('fw_hero_title', clean); } catch (_) {}
    }

    _applyTitleFont(fontClass) {
      const valid = ['font-serif', 'font-calligraphy', 'font-modern', 'font-italic'];
      const chosen = valid.includes(fontClass) ? fontClass : 'font-serif';
      valid.forEach((cls) => this.heroTitleOverlay.classList.remove(cls));
      this.heroTitleOverlay.classList.add(chosen);

      this.fontStylePicker.querySelectorAll('.font-chip').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.font === chosen);
      });
      try { localStorage.setItem('fw_hero_font', chosen); } catch (_) {}
    }

    _applyTitleVisibility(show) {
      this.heroTitleOverlay.classList.toggle('hidden-title', !show);
      try { localStorage.setItem('fw_hero_show', String(show)); } catch (_) {}
    }

    _spotlightHeroTitle(durationMs = 3400) {
      if (this.titleSpotlightTimer) clearTimeout(this.titleSpotlightTimer);
      this.heroTitleOverlay.classList.remove('dimmed');
      this.heroTitleOverlay.classList.add('spotlight');

      this.titleSpotlightTimer = setTimeout(() => {
        this.heroTitleOverlay.classList.remove('spotlight');
        if (this.photos.length > 0 || this.previewOnlyMode) {
          this.heroTitleOverlay.classList.add('dimmed');
        }
      }, durationMs);
    }

    _resetUiIdleTimer() {
      document.body.classList.remove('ui-auto-hidden');
      if (this.uiIdleTimer) {
        clearTimeout(this.uiIdleTimer);
        this.uiIdleTimer = null;
      }

      // 仅在烟花秀已开始、且未打开欢迎卡/抽屉时启用 3.2 秒自动隐身
      const isIdleEligible =
        this.welcomeCard.classList.contains('hidden') &&
        !this.photoDrawer.classList.contains('open') &&
        !this.settingsDrawer.classList.contains('open') &&
        !document.body.classList.contains('ui-hidden');

      if (isIdleEligible) {
        this.uiIdleTimer = setTimeout(() => {
          document.body.classList.add('ui-auto-hidden');
        }, 3200);
      }
    }

    _handleBgmFile(file) {
      if (!file) return;
      if (this.bgmUrl) URL.revokeObjectURL(this.bgmUrl);
      this.bgmUrl = URL.createObjectURL(file);
      this.bgmAudio.src = this.bgmUrl;
      this.bgmAudio.volume = Number(this.bgmVolumeSlider.value) / 100;
      this.bgmTrackName.textContent = file.name;

      this.bgmAudio.play().then(() => {
        this.bgmPlaying = true;
        this._updateBgmButton();
        this.showToast(`开始播放背景音乐：${file.name}`);
      }).catch(() => {
        this.bgmPlaying = false;
        this._updateBgmButton();
        this.showToast('音乐已导入，请点击“配乐”按钮开始播放');
      });
    }

    _toggleBgm() {
      if (!this.bgmUrl) {
        this.bgmInput.value = '';
        this.bgmInput.click();
        return;
      }
      if (this.bgmPlaying) {
        this.bgmAudio.pause();
        this.bgmPlaying = false;
        this.showToast('背景音乐已暂停');
      } else {
        this.bgmAudio.play().then(() => {
          this.bgmPlaying = true;
          this.showToast('背景音乐已继续播放');
        }).catch(() => {});
      }
      this._updateBgmButton();
    }

    _updateBgmButton() {
      this.bgmBtn.classList.toggle('active', this.bgmPlaying);
      this.bgmIcon.textContent = this.bgmPlaying ? '🎶' : '🎵';
      this.bgmLabel.textContent = this.bgmPlaying ? '配乐中' : (this.bgmUrl ? '已暂停' : '配乐');
    }

    _bindEvents() {
      // 文件选择
      const openPicker = () => {
        this.sound.unlock();
        if (this.photos.length >= MAX_PHOTOS) {
          this.showToast(`已达到上限 ${MAX_PHOTOS} 张，请先在相册中删除部分照片再添加`);
          this.toggleDrawer(true);
          return;
        }
        this.fileInput.value = '';
        this.fileInput.click();
      };

      document.getElementById('welcomeUploadBtn').addEventListener('click', openPicker);
      document.getElementById('uploadBtn').addEventListener('click', openPicker);
      document.getElementById('drawerAddBtn').addEventListener('click', openPicker);

      this.fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          this.addFiles(e.target.files);
        }
      });

      // 背景音乐导入与控制
      this.bgmBtn.addEventListener('click', () => {
        this.sound.unlock();
        this._toggleBgm();
      });

      document.getElementById('chooseBgmBtn').addEventListener('click', () => {
        this.bgmInput.value = '';
        this.bgmInput.click();
      });

      this.bgmInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this._handleBgmFile(e.target.files[0]);
        }
      });

      this.bgmVolumeSlider.addEventListener('input', (e) => {
        this.bgmAudio.volume = Number(e.target.value) / 100;
      });

      // 寄语文字、字体与显示设置
      document.getElementById('settingsBtn').addEventListener('click', () => {
        this.toggleSettingsDrawer();
      });
      document.getElementById('closeSettingsBtn').addEventListener('click', () => {
        this.toggleSettingsDrawer(false);
      });

      this.titleInput.addEventListener('input', (e) => {
        this._applyTitleText(e.target.value);
        this._spotlightHeroTitle(2600);
      });

      this.fontStylePicker.addEventListener('click', (e) => {
        const chip = e.target.closest('.font-chip');
        if (!chip) return;
        this._applyTitleFont(chip.dataset.font);
        this._spotlightHeroTitle(2600);
      });

      this.showTitleToggle.addEventListener('change', (e) => {
        this._applyTitleVisibility(e.target.checked);
      });

      // 纯烟花体验入口
      document.getElementById('previewOnlyBtn').addEventListener('click', () => {
        this.sound.unlock();
        this.previewOnlyMode = true;
        this.welcomeCard.classList.add('hidden');
        this._spotlightHeroTitle(3600);
        this.launchOneAt(window.innerWidth * 0.5, window.innerHeight * 0.34);
        this._scheduleAutoLaunch();
        this._updateUI();
        this._resetUiIdleTimer();
      });

      // 自动绽放开关
      this.autoPlayBtn.addEventListener('click', () => {
        this.sound.unlock();
        this.toggleAutoPlay();
      });

      // 音效开关
      this.soundBtn.addEventListener('click', () => {
        const next = !this.sound.enabled;
        this.sound.setEnabled(next);
        this.soundBtn.classList.toggle('active', next);
        this.soundIcon.textContent = next ? '🔊' : '🔇';
        this.soundLabel.textContent = next ? '音效开' : '已静音';
        this.showToast(next ? '真实烟花音效已开启' : '音效已静音');
      });

      // 相册抽屉开关
      document.getElementById('galleryBtn').addEventListener('click', () => {
        this.toggleDrawer();
      });
      document.getElementById('closeDrawerBtn').addEventListener('click', () => {
        this.toggleDrawer(false);
      });

      // 清空全部照片
      this.clearAllBtn.addEventListener('click', () => {
        this.clearAllPhotos();
      });

      // 沉浸模式（手动锁定隐藏 UI）
      document.getElementById('hideUiBtn').addEventListener('click', () => {
        this.toggleDrawer(false);
        this.toggleSettingsDrawer(false);
        document.body.classList.add('ui-hidden');
      });
      document.getElementById('restoreUiBtn').addEventListener('click', () => {
        document.body.classList.remove('ui-hidden');
        this._resetUiIdleTimer();
      });

      // 点击夜空画布任意位置发射烟花
      this.canvas.addEventListener('pointerdown', (e) => {
        if (this.photoDrawer.classList.contains('open')) {
          this.toggleDrawer(false);
        }
        if (this.settingsDrawer.classList.contains('open')) {
          this.toggleSettingsDrawer(false);
        }
        this.sound.unlock();
        this.launchOneAt(e.clientX, e.clientY);
      });

      // 鼠标移动 / 触屏自动唤醒隐身界面，静置 3.2 秒后淡隐
      ['pointermove', 'pointerdown', 'keydown'].forEach((evt) => {
        window.addEventListener(evt, () => this._resetUiIdleTimer(), { passive: true });
      });

      // 窗口拖拽上传图片
      window.addEventListener('dragenter', (e) => {
        e.preventDefault();
        this.dragCounter++;
        this.dragOverlay.classList.add('visible');
      });

      window.addEventListener('dragover', (e) => {
        e.preventDefault();
      });

      window.addEventListener('dragleave', (e) => {
        e.preventDefault();
        this.dragCounter = Math.max(0, this.dragCounter - 1);
        if (this.dragCounter === 0) {
          this.dragOverlay.classList.remove('visible');
        }
      });

      window.addEventListener('drop', (e) => {
        e.preventDefault();
        this.dragCounter = 0;
        this.dragOverlay.classList.remove('visible');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          this.sound.unlock();
          this.addFiles(e.dataTransfer.files);
        }
      });

      // 键盘快捷键：Space 暂停/继续，H 隐藏/显示界面
      window.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (e.code === 'Space') {
          e.preventDefault();
          this.toggleAutoPlay();
        } else if (e.key === 'h' || e.key === 'H') {
          document.body.classList.toggle('ui-hidden');
        }
      });

      // 切换浏览器标签页时自动暂停定时器，切回后恢复，防止烟花堆积
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this._clearAutoTimer();
        } else {
          this._scheduleAutoLaunch();
        }
      });
    }

    // ---------------------------------------------------------
    // 照片管理（最多 12 张，与每轮烟花数量一一对应）
    // ---------------------------------------------------------
    addFiles(fileList) {
      const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
      if (files.length === 0) {
        this.showToast('请选择图片格式文件（JPG / PNG / WebP 等）');
        return;
      }

      const remaining = MAX_PHOTOS - this.photos.length;
      if (remaining <= 0) {
        this.showToast(`最多只能上传 ${MAX_PHOTOS} 张照片`);
        return;
      }

      const toAdd = files.slice(0, remaining);
      const ignored = files.length - toAdd.length;
      const wasEmpty = this.photos.length === 0;

      toAdd.forEach((file) => {
        const url = URL.createObjectURL(file);
        const photoItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          url,
          name: file.name,
          aspect: 1,
          samples: []
        };
        this.photos.push(photoItem);
        this._preparePhotoSamples(photoItem);
      });

      // 重建本轮烟花队列，使烟花数量严格等于用户上传的照片数量
      this._rebuildRoundQueue();
      this.previewOnlyMode = false;
      this.welcomeCard.classList.add('hidden');

      if (ignored > 0) {
        this.showToast(`最多支持 ${MAX_PHOTOS} 张照片，已添加 ${toAdd.length} 张（忽略超出部分 ${ignored} 张）`);
      } else {
        this.showToast(`已添加 ${toAdd.length} 张照片，每轮将绽放 ${this.photos.length} 发专属烟花`);
      }

      this._updateUI();

      // 首次上传后立即发射第一发并点亮跨年烫金寄语
      if (wasEmpty) {
        this._spotlightHeroTitle(3800);
        this._resetUiIdleTimer();
        setTimeout(() => {
          this.launchOneAuto();
          this._scheduleAutoLaunch();
        }, 220);
      } else {
        this._scheduleAutoLaunch();
      }
    }

    removePhoto(id) {
      const idx = this.photos.findIndex((p) => p.id === id);
      if (idx === -1) return;
      const [removed] = this.photos.splice(idx, 1);
      URL.revokeObjectURL(removed.url);

      this._rebuildRoundQueue();
      this._updateUI();

      if (this.photos.length === 0 && !this.previewOnlyMode) {
        this._clearAutoTimer();
        this.welcomeCard.classList.remove('hidden');
      }
    }

    clearAllPhotos() {
      this.photos.forEach((p) => URL.revokeObjectURL(p.url));
      this.photos = [];
      this._rebuildRoundQueue();
      this._clearAutoTimer();
      this._updateUI();
      this.toggleDrawer(false);
      if (!this.previewOnlyMode) {
        this.welcomeCard.classList.remove('hidden');
      }
      this.showToast('已清空所有照片');
    }

    _rebuildRoundQueue() {
      this.roundQueue = [...this.photos];
      this.launchedInRound = 0;
      this.roundCount = 1;
    }

    _consumeNextPhoto() {
      if (this.photos.length === 0) return null;

      if (this.launchedInRound >= this.roundQueue.length) {
        this.roundQueue = [...this.photos];
        this.launchedInRound = 0;
        this.roundCount += 1;
      }

      const photo = this.roundQueue[this.launchedInRound];
      this.launchedInRound += 1;
      this._updateHudText();
      return photo;
    }

    // ---------------------------------------------------------
    // 发射控制：自动定时绽放 + 点击屏幕任意位置发射
    // ---------------------------------------------------------
    launchOneAt(x, y) {
      const photo = this._consumeNextPhoto();
      // 整场第一发、每轮第一发，以及每轮最后一发压轴，均触发超大巨型礼花与双层震撼音效
      const isFirst = this.totalLaunched === 0 || (this.photos.length > 0 && this.launchedInRound === 1);
      const isFinale = this.photos.length > 1 && this.launchedInRound === this.photos.length;
      const isGrand = isFirst || isFinale;
      if (isFirst || isFinale) {
        this._spotlightHeroTitle(isFinale ? 4400 : 3200);
      }
      this.totalLaunched += 1;
      this.engine.launch(x, y, photo, { isGrand, isFinale });
    }

    launchOneAuto() {
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;

      // 错落齐射编排：中段剩余至少 2 发且不是首尾压轴时，约 32% 概率触发左右对称双发齐射
      const remainingMiddle = this.photos.length - this.launchedInRound;
      const canDualSalvo =
        this.photos.length >= 4 &&
        this.launchedInRound >= 1 &&
        remainingMiddle >= 3 &&
        Math.random() < 0.32;

      if (canDualSalvo) {
        const yBase = rand(h * 0.24, h * 0.44);
        this.launchOneAt(rand(w * 0.22, w * 0.34), yBase);
        setTimeout(() => {
          this.launchOneAt(rand(w * 0.66, w * 0.78), yBase + rand(-24, 24));
        }, 140);
        return;
      }

      // 第一发与最后一发压轴优先在夜空黄金中央偏上位置盛大绽放
      const nextIsFirst = this.photos.length > 0 && (this.launchedInRound === 0 || this.launchedInRound >= this.photos.length);
      const nextIsFinale = this.photos.length > 1 && this.launchedInRound === this.photos.length - 1;

      if (nextIsFirst || nextIsFinale) {
        const tx = rand(w * 0.44, w * 0.56);
        const ty = rand(h * 0.26, h * 0.38);
        this.lastAutoX = tx;
        this.launchOneAt(tx, ty);
        return;
      }

      // 普通发在夜空黄金观赏区域内错开分布
      const minX = w * 0.18;
      const maxX = w * 0.82;
      let tx = rand(minX, maxX);

      if (this.lastAutoX !== null && Math.abs(tx - this.lastAutoX) < w * 0.2) {
        tx = this.lastAutoX > w * 0.5
          ? rand(minX, w * 0.44)
          : rand(w * 0.56, maxX);
      }
      this.lastAutoX = tx;

      const ty = rand(h * 0.22, h * 0.5);
      this.launchOneAt(tx, ty);
    }

    _scheduleFinaleConstellation() {
      if (this.finaleTimer) clearTimeout(this.finaleTimer);
      this.finaleTimer = setTimeout(() => {
        this._triggerFinaleConstellation();
      }, 2100);
    }

    _triggerFinaleConstellation() {
      if (this.photos.length < 2) return;
      this.finaleConstellation.innerHTML = '';
      this._spotlightHeroTitle(4400);

      const n = this.photos.length;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const cols = n <= 4 ? n : (n <= 8 ? Math.ceil(n / 2) : Math.ceil(n / 3));
      const rows = Math.ceil(n / cols);

      this.photos.forEach((photo, idx) => {
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        const rowItems = row === rows - 1 ? (n - row * cols) : cols;
        const xSpan = Math.min(w * 0.78, rowItems * 170);
        const startX = (w - xSpan) / 2 + xSpan / (rowItems * 2);
        const stepX = xSpan / rowItems;

        const px = startX + col * stepX + rand(-10, 10);
        const yBase = rows === 1 ? h * 0.54 : h * 0.34 + (row / Math.max(1, rows - 1)) * (h * 0.38);
        const py = yBase + rand(-12, 12);

        const card = document.createElement('div');
        card.className = 'constellation-photo';
        card.style.left = `${px}px`;
        card.style.top = `${py}px`;
        card.style.setProperty('--rot', `${rand(-5, 5).toFixed(1)}deg`);
        card.style.setProperty('--delay', `${idx * 95}ms`);

        const burstStyle = createFireworkStarburstStyle(12, '255, 222, 148');

        const img = document.createElement('img');
        img.src = photo.url;
        img.alt = photo.name || '星河回眸照片';
        img.style.setProperty('--burst-mask', burstStyle.maskUrl);

        const outline = document.createElement('img');
        outline.className = 'photo-outline-overlay';
        outline.src = burstStyle.outlineSrc;
        outline.alt = '';

        card.appendChild(img);
        card.appendChild(outline);

        card.addEventListener('animationend', () => card.remove());
        this.finaleConstellation.appendChild(card);
      });
    }

    toggleAutoPlay() {
      this.autoPlay = !this.autoPlay;
      if (this.autoPlay) {
        this._scheduleAutoLaunch();
      } else {
        this._clearAutoTimer();
      }
      this._updateUI();
    }

    _clearAutoTimer() {
      if (this.autoTimer) {
        clearTimeout(this.autoTimer);
        this.autoTimer = null;
      }
    }

    _scheduleAutoLaunch() {
      this._clearAutoTimer();
      if (!this.autoPlay || document.hidden) return;
      if (this.photos.length === 0 && !this.previewOnlyMode) return;

      // 一轮放完留出星河回眸的完整观赏时间，再开启下一轮
      const isRoundEnd = this.photos.length > 0 && this.launchedInRound >= this.photos.length;
      const delay = isRoundEnd ? (this.photos.length >= 2 ? 6400 : 2100) : rand(1100, 1500);

      this.autoTimer = setTimeout(() => {
        this.launchOneAuto();
        this._scheduleAutoLaunch();
      }, delay);
    }

    // 预采样照片真实像素点阵与宽高比（用于“烟花星火聚拢成照片 → 关灯碎裂成星尘”）
    _preparePhotoSamples(photoItem) {
      const img = new Image();
      img.onload = () => {
        const nw = img.naturalWidth || 1;
        const nh = img.naturalHeight || 1;
        photoItem.aspect = nw / nh;

        // 手机端自动降采样保障 60fps 丝滑体验，桌面端更细腻
        const targetCount = IS_MOBILE ? 210 : 380;
        const cols = Math.max(10, Math.round(Math.sqrt(targetCount * photoItem.aspect)));
        const rows = Math.max(10, Math.round(targetCount / cols));

        const off = document.createElement('canvas');
        off.width = cols;
        off.height = rows;
        const octx = off.getContext('2d', { willReadFrequently: true });
        octx.drawImage(img, 0, 0, cols, rows);

        try {
          const data = octx.getImageData(0, 0, cols, rows).data;
          const samples = [];
          for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
              const idx = (y * cols + x) * 4;
              const a = data[idx + 3];
              if (a < 40) continue;
              const r = data[idx];
              const g = data[idx + 1];
              const b = data[idx + 2];
              const nx = (x + 0.5) / cols - 0.5;
              const ny = (y + 0.5) / rows - 0.5;
              // 按烟花星芒大致径向轮廓过滤最外四角像素，让聚拢与碎裂的星火更贴合烟花轮廓
              const dist = Math.hypot(nx * 2, ny * 2);
              if (dist > 0.96) continue;
              // 提亮暗部像素少许，让星火粒子在黑夜中更璀璨通透
              const br = Math.min(255, Math.round(r * 1.12 + 24));
              const bg = Math.min(255, Math.round(g * 1.12 + 22));
              const bb = Math.min(255, Math.round(b * 1.12 + 20));
              samples.push({
                nx,
                ny,
                r: br,
                g: bg,
                b: bb
              });
            }
          }
          photoItem.samples = samples;
        } catch (_) {
          photoItem.samples = [];
        }
      };
      img.src = photoItem.url;
    }

    // ---------------------------------------------------------
    // 照片“烟花粒子聚拢开灯 → 柔边原图停留 → 关灯碎裂成余烬星尘”
    // ---------------------------------------------------------
    spawnLampPhoto({ x, y, rgb, photoData }) {
      // 限制同屏照片数量，防止连点造成画面过密遮挡
      while (this.photoStage.children.length >= MAX_ACTIVE_PHOTOS) {
        this.photoStage.firstElementChild.remove();
      }

      // 按原图宽高比计算精确展示尺寸（略放大一点以抵消烟花锯齿边缘裁切，让中间画面更饱满清晰）
      const aspect = photoData.aspect || 1;
      const maxW = Math.min(350, window.innerWidth * 0.66);
      const maxH = Math.min(350, window.innerHeight * 0.52);
      let boxW = maxW;
      let boxH = boxW / aspect;
      if (boxH > maxH) {
        boxH = maxH;
        boxW = boxH * aspect;
      }
      boxW = Math.max(155, Math.round(boxW));
      boxH = Math.max(135, Math.round(boxH));

      // 计算安全显示坐标，防止屏幕边缘爆炸时照片被裁切
      const padX = Math.max(boxW * 0.58, Math.min(185, window.innerWidth * 0.34));
      const padTop = Math.max(boxH * 0.62, Math.min(170, window.innerHeight * 0.28));
      const padBottom = Math.max(boxH * 0.65, Math.min(200, window.innerHeight * 0.32));

      const safeX = clamp(x, padX, window.innerWidth - padX);
      const safeY = clamp(y, padTop, window.innerHeight - padBottom);
      const rotDeg = rand(-3.5, 3.5);
      const rotRad = (rotDeg * Math.PI) / 180;

      // 阶段 1：爆炸瞬间立刻发射采样自照片颜色的星火粒子，呈烟花状展开聚拢到原图位置
      if (photoData.samples && photoData.samples.length > 0) {
        this.engine.spawnPhotoFormBurst(x, y, safeX, safeY, boxW, boxH, rotRad, photoData.samples);
      }

      const wrapper = document.createElement('div');
      wrapper.className = 'burst-photo';
      wrapper.style.left = `${safeX}px`;
      wrapper.style.top = `${safeY}px`;
      wrapper.style.setProperty('--glow-rgb', rgb);
      wrapper.style.setProperty('--rot', `${rotDeg.toFixed(2)}deg`);
      wrapper.style.setProperty('--duration', `${PHOTO_DURATION_MS}ms`);

      const halo = document.createElement('div');
      halo.className = 'photo-halo';

      const frameWrap = document.createElement('div');
      frameWrap.className = 'photo-frame-wrap';

      const burstStyle = createFireworkStarburstStyle(12, '255, 224, 152');

      const frame = document.createElement('div');
      frame.className = 'photo-frame';
      frame.style.width = `${boxW}px`;
      frame.style.height = `${boxH}px`;
      frame.style.setProperty('--burst-mask', burstStyle.maskUrl);

      const img = document.createElement('img');
      img.src = photoData.url;
      img.alt = photoData.name || '烟花照片';
      img.decoding = 'async';

      const vignette = document.createElement('div');
      vignette.className = 'photo-vignette';

      const veil = document.createElement('div');
      veil.className = 'lamp-veil';

      const outline = document.createElement('img');
      outline.className = 'photo-outline-overlay';
      outline.src = burstStyle.outlineSrc;
      outline.alt = '';

      frame.appendChild(img);
      frame.appendChild(vignette);
      frame.appendChild(veil);
      frameWrap.appendChild(frame);
      frameWrap.appendChild(outline);
      wrapper.appendChild(halo);
      wrapper.appendChild(frameWrap);

      // 阶段 3（约 3.5s 关灯瞬间）：照片由亮渐暗的同时重新碎裂成彩色+暖金余烬星尘缓缓垂落
      const dissolveTimer = setTimeout(() => {
        if (wrapper.isConnected && photoData.samples && photoData.samples.length > 0) {
          this.engine.spawnPhotoDissolveBurst(safeX, safeY, boxW, boxH, rotRad, photoData.samples);
        }
      }, Math.round(PHOTO_DURATION_MS * 0.67));

      // 动画完整走完后自动清理 DOM
      wrapper.addEventListener('animationend', (e) => {
        if (e.target === wrapper) {
          clearTimeout(dissolveTimer);
          wrapper.remove();
        }
      });

      this.photoStage.appendChild(wrapper);
    }

    // ---------------------------------------------------------
    // UI 更新与抽屉渲染
    // ---------------------------------------------------------
    toggleDrawer(forceState) {
      const open = typeof forceState === 'boolean'
        ? forceState
        : !this.photoDrawer.classList.contains('open');
      if (open) this.toggleSettingsDrawer(false);
      this.photoDrawer.classList.toggle('open', open);
      this.photoDrawer.setAttribute('aria-hidden', String(!open));
      this._resetUiIdleTimer();
    }

    toggleSettingsDrawer(forceState) {
      const open = typeof forceState === 'boolean'
        ? forceState
        : !this.settingsDrawer.classList.contains('open');
      if (open) this.photoDrawer.classList.remove('open');
      this.settingsDrawer.classList.toggle('open', open);
      this.settingsDrawer.setAttribute('aria-hidden', String(!open));
      this._resetUiIdleTimer();
    }

    _updateHudText() {
      const total = this.photos.length;
      if (total > 0) {
        const current = this.launchedInRound === 0 ? 0 : this.launchedInRound;
        this.hudText.textContent = `第 ${this.roundCount} 轮 · 烟花 ${current} / ${total} 发`;
      } else if (this.previewOnlyMode) {
        this.hudText.textContent = '纯烟花预览模式（可随时上传 1～12 张照片）';
      } else {
        this.hudText.textContent = `等待上传照片（最多 ${MAX_PHOTOS} 张）`;
      }
    }

    _updateUI() {
      const total = this.photos.length;
      this.photoCountBadge.textContent = `${total}/${MAX_PHOTOS}`;
      this.drawerSubtitle.textContent = `已上传 ${total} / ${MAX_PHOTOS} 张 · 每轮发射 ${total} 发烟花`;
      this.clearAllBtn.disabled = total === 0;

      this.autoPlayBtn.classList.toggle('active', this.autoPlay);
      this.autoPlayIcon.textContent = this.autoPlay ? '⏸' : '▶';
      this.autoPlayLabel.textContent = this.autoPlay ? '自动绽放' : '已暂停';
      this.statusDot.classList.toggle('paused', !this.autoPlay || (total === 0 && !this.previewOnlyMode));

      this._updateHudText();
      this._renderPhotoGrid();
    }

    _renderPhotoGrid() {
      this.photoGrid.innerHTML = '';

      if (this.photos.length === 0) {
        const tip = document.createElement('div');
        tip.className = 'empty-grid-tip';
        tip.textContent = `还没有上传照片，点击下方按钮添加 1～${MAX_PHOTOS} 张吧`;
        this.photoGrid.appendChild(tip);
        return;
      }

      this.photos.forEach((photo, index) => {
        const item = document.createElement('div');
        item.className = 'thumb-item';

        const img = document.createElement('img');
        img.src = photo.url;
        img.alt = photo.name;

        const badge = document.createElement('span');
        badge.className = 'thumb-index';
        badge.textContent = `#${index + 1}`;

        const delBtn = document.createElement('button');
        delBtn.className = 'thumb-delete';
        delBtn.type = 'button';
        delBtn.title = '删除这张照片';
        delBtn.textContent = '×';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.removePhoto(photo.id);
        });

        item.appendChild(img);
        item.appendChild(badge);
        item.appendChild(delBtn);
        this.photoGrid.appendChild(item);
      });
    }

    showToast(message) {
      const el = document.createElement('div');
      el.className = 'toast';
      el.textContent = message;
      this.toastContainer.appendChild(el);

      setTimeout(() => {
        el.classList.add('fade-out');
        setTimeout(() => el.remove(), 300);
      }, 2600);
    }
  }

  // 启动应用
  window.addEventListener('DOMContentLoaded', () => {
    window.__fireworksApp = new FireworksPhotoShowApp();
  });
})();
