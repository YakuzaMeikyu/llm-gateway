import { useEffect, useRef, useState } from "react";

const ATLAS = { width: 192, height: 108, columns: 12, frames: 137 } as const;
const ATLAS_URL = "/breach-atlas.webp";
const PLAY_MS = 5700;
const CYCLE_MS = 6300;
const FONT_SIZE = 7;
const FRAME_RATE = 24;
const FRAME_INTERVAL = 1000 / FRAME_RATE;
const ACTIVE_OPACITY = 0.65;
const DOT_OPACITY = ACTIVE_OPACITY * 0.8 * 0.58;
const CODE_OPACITY = 0.4;
const FALLBACK_CODE_COLOR = "#b7c8fe";
const ALPHA_BUCKETS = 16;
const ALPHA_CUTOFF = 0.015;
const STATIC_FRAME = 64;
const PHRASES = [
  "// Everything is a plugin",
  "ctx.plugin(Agent)",
  "await agent.run()",
  'ctx.on("turn/end", next)',
  "const tools = ctx.tools",
  "await session.append(event)",
  "return next()",
  "ctx.effect(() => dispose)",
  "const { skills } = ctx",
  "yield tool.result",
  "type Context = Harness",
  "MCP.connect()",
  "useSession()",
  "const workspace = cwd",
  "await runtime.start()",
  "// Creator Mode",
];

interface DotBucket {
  alpha: number;
  dots: Float32Array;
}

interface FrameData {
  buckets: DotBucket[];
  mask: ImageData;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

export default function WhaleBackdrop({ active }: { active: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReducedMotion(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!active) return;
    const hostEntry = hostRef.current;
    const canvasNode = canvasRef.current;
    if (!hostEntry || !canvasNode) return;
    const host = hostEntry;
    const context = canvasNode.getContext("2d");
    if (!context) return;
    const canvas = canvasNode;
    const ctx = context;
    const lettering = document.createElement("canvas");
    const mask = document.createElement("canvas");
    const inkContext = lettering.getContext("2d");
    const matteContext = mask.getContext("2d");
    if (!inkContext || !matteContext) return;
    const ink = inkContext;
    const matte = matteContext;
    mask.width = ATLAS.width;
    mask.height = ATLAS.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cycleStart = performance.now();
    const frames: Array<FrameData | undefined> = [];
    let width = 0;
    let height = 0;
    let sceneWidth = 0;
    let sceneHeight = 0;
    let left = 0;
    let top = 0;
    let cell = 0;
    let pixels: Uint8ClampedArray | undefined;
    let frameHandle = 0;
    let wakeHandle = 0;
    let lastDraw = -Infinity;
    let disposed = false;
    let dotsColor = "#f7ad31";
    let codeColor = FALLBACK_CODE_COLOR;

    function buildFrame(frame: number): FrameData | null {
      const cached = frames[frame];
      if (cached) return cached;
      if (!pixels) return null;
      const columns = ATLAS.width;
      const rows = ATLAS.height;
      const stratum = columns * ATLAS.columns;
      const originX = (frame % ATLAS.columns) * columns;
      const originY = Math.floor(frame / ATLAS.columns) * rows;
      const bucketDots: number[][] = Array.from({ length: ALPHA_BUCKETS }, () => []);
      const frameMask = new ImageData(columns, rows);
      const maskData = frameMask.data;
      for (let y = 0; y < rows; y += 1) {
        const sourceRow = ((originY + y) * stratum + originX) * 4;
        const maskRow = y * columns * 4;
        for (let x = 0; x < columns; x += 1) {
          const sourceIndex = sourceRow + x * 4;
          const rawAlpha = pixels[sourceIndex + 1] ?? 0;
          if (rawAlpha > 0) {
            const alpha = rawAlpha / 255;
            if (alpha >= ALPHA_CUTOFF) {
              const bucket = Math.min(ALPHA_BUCKETS - 1, Math.floor(alpha * ALPHA_BUCKETS));
              const target = bucketDots[bucket] as number[];
              target.push(x + 0.5, y + 0.5, (pixels[sourceIndex] ?? 0) / 255);
            }
            maskData[maskRow + x * 4 + 3] = rawAlpha;
          }
        }
      }
      const buckets: DotBucket[] = [];
      for (let index = 0; index < bucketDots.length; index += 1) {
        const dotsInBucket = bucketDots[index] as number[];
        if (dotsInBucket.length > 0) {
          buckets.push({
            alpha: (index + 0.5) / ALPHA_BUCKETS,
            dots: Float32Array.from(dotsInBucket),
          });
        }
      }
      const data: FrameData = { buckets, mask: frameMask };
      frames[frame] = data;
      return data;
    }

    function buildLettering(): void {
      lettering.width = Math.ceil(sceneWidth * dpr);
      lettering.height = Math.ceil(sceneHeight * dpr);
      ink.setTransform(dpr, 0, 0, dpr, 0, 0);
      ink.fillStyle = codeColor;
      ink.font = `500 ${FONT_SIZE}px ui-monospace, Menlo, Consolas, monospace`;
      ink.textBaseline = "middle";
      let seed = 0x9e3779b9;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
      const words: Array<{ text: string; x: number; y: number; alpha: number }> = [];
      for (let y = FONT_SIZE; y < sceneHeight; y += FONT_SIZE * 1.2) {
        for (let x = -random() * FONT_SIZE * 10; x < sceneWidth;) {
          const text = PHRASES[Math.floor(random() * PHRASES.length)] as string;
          const room = ink.measureText(text).width;
          words.push({ text, x, y, alpha: 0.65 + random() * 0.35 });
          x += room + FONT_SIZE * (0.35 + random() * 0.65);
        }
      }
      for (const word of words) {
        ink.globalAlpha = word.alpha;
        ink.fillText(word.text, word.x, word.y);
      }
      ink.globalAlpha = 1;
    }

    function clearScene(): void {
      ctx.clearRect(0, 0, sceneWidth, sceneHeight);
    }

    function drawCode(data: FrameData, fade: number): void {
      matte.putImageData(data.mask, 0, 0);
      clearScene();
      ctx.save();
      ctx.globalAlpha = Math.min(1, ACTIVE_OPACITY * 1.5) * CODE_OPACITY * fade;
      ctx.drawImage(lettering, 0, 0, sceneWidth, sceneHeight);
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(mask, 0, 0, sceneWidth, sceneHeight);
      ctx.restore();
    }

    function drawDots(data: FrameData, fade: number): void {
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = dotsColor;
      for (const bucket of data.buckets) {
        ctx.globalAlpha = bucket.alpha * DOT_OPACITY * fade;
        const packed = bucket.dots;
        ctx.beginPath();
        for (let index = 0; index < packed.length; index += 3) {
          const cx = (packed[index] as number) * cell;
          const cy = (packed[index + 1] as number) * cell;
          const radius = (packed[index + 2] as number) * cell;
          ctx.moveTo(cx + radius, cy);
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.restore();
    }

    function paint(frame: number, fade: number): void {
      const data = buildFrame(frame);
      if (!data) {
        clearScene();
        return;
      }
      drawCode(data, fade);
      drawDots(data, fade);
    }

    function drawAt(now: number): boolean {
      const phase = (now - cycleStart) % CYCLE_MS;
      if (phase >= PLAY_MS) {
        clearScene();
        return false;
      }
      const progress = phase / PLAY_MS;
      const frame = Math.min(ATLAS.frames - 1, Math.floor(progress * ATLAS.frames));
      const fade = Math.min(1, progress * 15, (1 - progress) * 10);
      paint(frame, fade);
      return true;
    }

    function sleep(untilNextCycle: number): void {
      wakeHandle = window.setTimeout(() => {
        if (disposed) return;
        frameHandle = requestAnimationFrame(tick);
      }, Math.max(16, untilNextCycle));
    }

    function tick(now: number): void {
      if (disposed) return;
      if (!document.hidden && now - lastDraw + 0.5 >= FRAME_INTERVAL) {
        lastDraw = now;
        if (!drawAt(now)) {
          const phase = (now - cycleStart) % CYCLE_MS;
          sleep(CYCLE_MS - phase);
          return;
        }
      }
      frameHandle = requestAnimationFrame(tick);
    }

    function resize(): void {
      const nextWidth = host.clientWidth;
      const nextHeight = host.clientHeight;
      if (nextWidth <= 0 || nextHeight <= 0) return;
      if (nextWidth === width && nextHeight === height) return;
      width = nextWidth;
      height = nextHeight;
      sceneWidth = Math.min(Math.max(width * 0.94, 720), height * 1.6, 1120) * 1.12;
      sceneHeight = (sceneWidth * ATLAS.height) / ATLAS.width;
      left = (width - sceneWidth) / 2;
      top = height * 0.43 - sceneHeight / 2;
      cell = sceneWidth / ATLAS.width;
      canvas.width = Math.round(sceneWidth * dpr);
      canvas.height = Math.round(sceneHeight * dpr);
      canvas.style.left = `${left}px`;
      canvas.style.top = `${top}px`;
      canvas.style.width = `${sceneWidth}px`;
      canvas.style.height = `${sceneHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = dotsColor;
      buildLettering();
      lastDraw = -Infinity;
    }

    function drawStatic(): void {
      paint(STATIC_FRAME, 1);
    }

    const initialStyle = getComputedStyle(canvas);
    dotsColor = initialStyle.color || dotsColor;
    codeColor = initialStyle.getPropertyValue("--whale-code").trim() || FALLBACK_CODE_COLOR;
    resize();
    const themeObserver = new MutationObserver(() => {
      const style = getComputedStyle(canvas);
      dotsColor = style.color || dotsColor;
      codeColor = style.getPropertyValue("--whale-code").trim() || FALLBACK_CODE_COLOR;
      ctx.fillStyle = dotsColor;
      buildLettering();
      if (reducedMotion) drawStatic();
      else lastDraw = -Infinity;
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const image = new Image();
    const observer = new ResizeObserver(() => {
      resize();
      if (pixels && reducedMotion) drawStatic();
    });
    observer.observe(host);

    image.onload = () => {
      if (disposed) return;
      try {
        const source = document.createElement("canvas");
        source.width = image.naturalWidth;
        source.height = image.naturalHeight;
        if (
          source.width !== ATLAS.width * ATLAS.columns ||
          source.height !== ATLAS.height * Math.ceil(ATLAS.frames / ATLAS.columns)
        ) {
          throw new Error("unexpected atlas dimensions");
        }
        const reader = source.getContext("2d");
        if (!reader) throw new Error("canvas context unavailable");
        reader.drawImage(image, 0, 0);
        pixels = reader.getImageData(0, 0, source.width, source.height).data;
        source.width = 0;
        source.height = 0;
      } catch (error) {
        console.warn("portal whale animation unavailable", error);
        return;
      }
      resize();
      if (reducedMotion) {
        drawStatic();
        return;
      }
      lastDraw = -Infinity;
      frameHandle = requestAnimationFrame(tick);
    };
    image.onerror = () => {
      if (!disposed) console.warn("portal whale atlas failed to load");
    };
    image.src = ATLAS_URL;

    if (reducedMotion) drawStatic();

    return () => {
      disposed = true;
      themeObserver.disconnect();
      cancelAnimationFrame(frameHandle);
      window.clearTimeout(wakeHandle);
      observer.disconnect();
      image.onload = null;
      image.onerror = null;
      image.src = "";
      lettering.width = 0;
      lettering.height = 0;
      mask.width = 0;
      mask.height = 0;
      frames.length = 0;
      pixels = undefined;
    };
  }, [active, reducedMotion]);

  return (
    <div className="whale-backdrop" aria-hidden="true" ref={hostRef}>
      <canvas ref={canvasRef} className="whale-dots" />
    </div>
  );
}
