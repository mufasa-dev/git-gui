import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { useApp } from "../../context/AppContext";
import { formatSize } from "../../utils/file";

export type AudioAccent = "blue" | "rose" | "emerald";

export type AudioMeta = {
  duration: number;
  sampleRate?: number;
  channels?: number;
  size: number;
};

type Props = {
  /** Áudio como data URL (vem do backend, igual às imagens do diff). */
  src?: string;
  loading?: boolean;
  fileName: string;
  /** Rótulo da versão, ex.: "Versão antiga". */
  label?: string;
  labelIcon?: string;
  accent?: AudioAccent;
  onMeta?: (meta: AudioMeta | undefined) => void;
};

const ACCENTS: Record<AudioAccent, {
  gradient: string;
  playhead: string;
  chip: string;
  glow: string;
  ring: string;
  active: string;
  range: string;
  shadow: string;
}> = {
  blue: {
    gradient: "from-blue-500 to-indigo-500",
    playhead: "bg-blue-500 dark:bg-blue-400",
    chip: "bg-blue-500/10 text-blue-700 dark:text-blue-300 ring-blue-500/20",
    glow: "bg-blue-500/20",
    ring: "focus-visible:ring-blue-500/40",
    active: "text-blue-600 dark:text-blue-400 bg-blue-500/10",
    range: "accent-blue-500",
    shadow: "shadow-blue-500/30",
  },
  rose: {
    gradient: "from-rose-500 to-pink-500",
    playhead: "bg-rose-500 dark:bg-rose-400",
    chip: "bg-rose-500/10 text-rose-700 dark:text-rose-300 ring-rose-500/20",
    glow: "bg-rose-500/20",
    ring: "focus-visible:ring-rose-500/40",
    active: "text-rose-600 dark:text-rose-400 bg-rose-500/10",
    range: "accent-rose-500",
    shadow: "shadow-rose-500/30",
  },
  emerald: {
    gradient: "from-emerald-500 to-teal-500",
    playhead: "bg-emerald-500 dark:bg-emerald-400",
    chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 ring-emerald-500/20",
    glow: "bg-emerald-500/20",
    ring: "focus-visible:ring-emerald-500/40",
    active: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
    range: "accent-emerald-500",
    shadow: "shadow-emerald-500/30",
  },
};

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const PEAK_RESOLUTION = 1000;
const VOLUME_KEY = "audio-player-volume";

// Só um player toca por vez (ex.: versão antiga x nova).
let activeAudio: HTMLAudioElement | null = null;
let sharedContext: AudioContext | null = null;

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (value: number) => value.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const meta = dataUrl.slice(5, comma);
  const mime = meta.replace(/;base64$/, "") || "application/octet-stream";
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function decodePeaks(buffer: ArrayBuffer) {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  sharedContext ??= new Ctx();
  const audio = await sharedContext.decodeAudioData(buffer);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
  const length = audio.length;
  const block = Math.max(1, Math.floor(length / PEAK_RESOLUTION));
  const buckets = Math.min(PEAK_RESOLUTION, length);
  const peaks: number[] = new Array(buckets).fill(0);

  for (let b = 0; b < buckets; b++) {
    const start = b * block;
    const end = Math.min(length, start + block);
    const step = Math.max(1, Math.floor((end - start) / 512));
    let max = 0;
    for (const data of channels) {
      for (let i = start; i < end; i += step) {
        const value = Math.abs(data[i]);
        if (value > max) max = value;
      }
    }
    peaks[b] = max;
  }

  const top = peaks.reduce((acc, value) => Math.max(acc, value), 0) || 1;
  return {
    peaks: peaks.map(value => value / top),
    duration: audio.duration,
    sampleRate: audio.sampleRate,
    channels: audio.numberOfChannels,
  };
}

function readStoredVolume(): number {
  try {
    const stored = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(stored) && stored >= 0 && stored <= 1 && localStorage.getItem(VOLUME_KEY) !== null ? stored : 0.8;
  } catch {
    return 0.8;
  }
}

export default function AudioPlayer(props: Props) {
  const { t } = useApp();
  const accent = () => ACCENTS[props.accent ?? "blue"];

  const [audioEl, setAudioEl] = createSignal<HTMLAudioElement>();
  let waveRef: HTMLDivElement | undefined;
  let rafId = 0;

  const [objectUrl, setObjectUrl] = createSignal<string>();
  const [size, setSize] = createSignal(0);
  const [peaks, setPeaks] = createSignal<number[]>([]);
  const [decoding, setDecoding] = createSignal(false);
  const [sampleRate, setSampleRate] = createSignal<number>();
  const [channelCount, setChannelCount] = createSignal<number>();
  const [duration, setDuration] = createSignal(0);
  const [currentTime, setCurrentTime] = createSignal(0);
  const [playing, setPlaying] = createSignal(false);
  const [volume, setVolume] = createSignal(readStoredVolume());
  const [muted, setMuted] = createSignal(false);
  const [loop, setLoop] = createSignal(false);
  const [speed, setSpeed] = createSignal(1);
  const [error, setError] = createSignal(false);
  const [hoverRatio, setHoverRatio] = createSignal<number | null>(null);
  const [dragging, setDragging] = createSignal(false);
  const [barCount, setBarCount] = createSignal(120);

  const extension = createMemo(() => props.fileName.split(".").pop()?.toUpperCase() ?? "");
  const shortName = createMemo(() => props.fileName.split(/[\\/]/).pop() ?? props.fileName);
  const progress = createMemo(() => duration() > 0 ? Math.min(1, currentTime() / duration()) : 0);
  const ready = () => Boolean(objectUrl()) && !error();

  // Prepara o blob, o elemento <audio> e a forma de onda sempre que a fonte muda.
  let loadId = 0;
  createEffect(on(() => props.src, (src) => {
    const id = ++loadId;
    releaseElement(audioEl());
    setAudioEl(undefined);
    setPlaying(false);
    cancelAnimationFrame(rafId);
    setDragging(false);
    setError(false);
    setPeaks([]);
    setDuration(0);
    setCurrentTime(0);
    setSampleRate(undefined);
    setChannelCount(undefined);
    revokeLater(objectUrl());
    setObjectUrl(undefined);
    setSize(0);

    if (!src) return;

    let blob: Blob;
    try {
      blob = dataUrlToBlob(src);
    } catch {
      setError(true);
      return;
    }
    setSize(blob.size);
    setObjectUrl(URL.createObjectURL(blob));

    setDecoding(true);
    blob.arrayBuffer()
      .then(decodePeaks)
      .then(result => {
        if (id !== loadId) return;
        setPeaks(result.peaks);
        setSampleRate(result.sampleRate);
        setChannelCount(result.channels);
        if (!duration() && Number.isFinite(result.duration)) setDuration(result.duration);
      })
      .catch(() => { /* sem forma de onda: o player continua funcionando */ })
      .finally(() => { if (id === loadId) setDecoding(false); });
  }));

  createEffect(() => {
    if (!ready() && !props.loading && !props.src) {
      props.onMeta?.(undefined);
      return;
    }
    if (duration() > 0) {
      props.onMeta?.({ duration: duration(), sampleRate: sampleRate(), channels: channelCount(), size: size() });
    }
  });

  createEffect(() => {
    const el = audioEl();
    if (!el) return;
    el.volume = volume();
    el.muted = muted();
    el.loop = loop();
    el.playbackRate = speed();
  });

  createEffect(on(volume, (value) => {
    try { localStorage.setItem(VOLUME_KEY, String(value)); } catch { /* armazenamento indisponível */ }
  }, { defer: true }));

  onMount(() => {
    if (!waveRef) return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width ?? 0;
      setBarCount(Math.max(32, Math.min(220, Math.floor(width / 5))));
    });
    observer.observe(waveRef);
    onCleanup(() => observer.disconnect());
  });

  onCleanup(() => {
    cancelAnimationFrame(rafId);
    const el = audioEl();
    if (activeAudio === el) activeAudio = null;
    releaseElement(el);
    revokeLater(objectUrl());
  });

  const bars = createMemo(() => {
    const count = barCount();
    const source = peaks();
    if (source.length === 0) {
      // Forma de onda decorativa enquanto decodifica (ou se não der para decodificar).
      return Array.from({ length: count }, (_, i) =>
        0.25 + 0.35 * Math.abs(Math.sin(i * 0.35) * Math.cos(i * 0.11)));
    }
    const per = source.length / count;
    return Array.from({ length: count }, (_, i) => {
      const start = Math.floor(i * per);
      const end = Math.max(start + 1, Math.floor((i + 1) * per));
      let max = 0;
      for (let j = start; j < end && j < source.length; j++) max = Math.max(max, source[j]);
      return 0.08 + 0.92 * Math.pow(max, 0.8);
    });
  });

  function releaseElement(el: HTMLAudioElement | undefined) {
    if (!el) return;
    el.pause();
    el.removeAttribute("src");
    el.load();
  }

  function revokeLater(url: string | undefined) {
    if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const startTicking = () => {
    cancelAnimationFrame(rafId);
    const loop = () => {
      const el = audioEl();
      if (!el) return;
      if (!dragging()) setCurrentTime(el.currentTime);
      if (!el.paused && !el.ended) {
        rafId = requestAnimationFrame(loop);
      } else {
        setPlaying(false);
      }
    };
    rafId = requestAnimationFrame(loop);
  };

  const syncTime = (event: Event) => {
    const el = event.currentTarget as HTMLAudioElement;
    if (el === audioEl() && !dragging()) setCurrentTime(el.currentTime);
  };

  const syncDuration = (event: Event) => {
    const el = event.currentTarget as HTMLAudioElement;
    if (el === audioEl() && Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
  };

  const toggle = async () => {
    const el = audioEl();
    if (!el || !ready()) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    // Recomeça do início explicitamente depois de terminar.
    if (el.ended || (duration() > 0 && el.currentTime >= duration() - 0.05)) {
      el.currentTime = 0;
      setCurrentTime(0);
    }
    try {
      await el.play();
    } catch (err) {
      if (el !== audioEl()) return;
      // AbortError (pausado ou trocado no meio do carregamento) não é problema de formato.
      if ((err as DOMException)?.name === "NotSupportedError") setError(true);
      setPlaying(!el.paused);
    }
  };

  const seekTo = (seconds: number) => {
    const el = audioEl();
    if (!el || !duration()) return;
    const clamped = Math.max(0, Math.min(duration(), seconds));
    el.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const skip = (delta: number) => seekTo((audioEl()?.currentTime ?? 0) + delta);

  const ratioFromEvent = (event: PointerEvent) => {
    if (!waveRef) return 0;
    const rect = waveRef.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  };

  const onWavePointerDown = (event: PointerEvent) => {
    if (!ready() || !duration()) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    setDragging(true);
    setCurrentTime(ratioFromEvent(event) * duration());
  };

  const onWavePointerMove = (event: PointerEvent) => {
    const ratio = ratioFromEvent(event);
    setHoverRatio(ratio);
    if (dragging()) setCurrentTime(ratio * duration());
  };

  const onWavePointerUp = (event: PointerEvent) => {
    if (!dragging()) return;
    setDragging(false);
    seekTo(ratioFromEvent(event) * duration());
  };

  const cycleSpeed = () => {
    const index = SPEEDS.indexOf(speed());
    setSpeed(SPEEDS[(index + 1) % SPEEDS.length]);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.tagName === "INPUT") return;
    if (event.key === " " || event.key.toLowerCase() === "k") {
      event.preventDefault();
      void toggle();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      skip(-5);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      skip(5);
    } else if (event.key.toLowerCase() === "m") {
      setMuted(value => !value);
    }
  };

  const volumeIcon = () => {
    if (muted() || volume() === 0) return "fa-volume-xmark";
    if (volume() < 0.5) return "fa-volume-low";
    return "fa-volume-high";
  };

  const channelLabel = () => {
    const count = channelCount();
    if (!count) return undefined;
    if (count === 1) return t("audio").mono;
    if (count === 2) return t("audio").stereo;
    return t("audio").channels.replace("{{count}}", String(count));
  };

  const metaLine = createMemo(() => [
    extension(),
    size() ? formatSize(size()) : undefined,
    sampleRate() ? `${(sampleRate()! / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} kHz` : undefined,
    channelLabel(),
  ].filter(Boolean).join(" · "));

  const iconBase = "flex h-9 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100";
  const iconButton = "flex h-9 w-9 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100";

  return (
    <div
      tabIndex={0}
      onKeyDown={onKeyDown}
      title={t("audio").shortcuts}
      class={`group/audio relative overflow-hidden rounded-2xl border border-gray-200 bg-white/90 p-4 shadow-sm outline-none transition-shadow hover:shadow-md focus-visible:ring-2 dark:border-slate-700/70 dark:bg-slate-900/70 ${accent().ring}`}
    >
      {/* Brilho decorativo no canto, na cor da versão */}
      <div class={`pointer-events-none absolute -right-20 -top-24 h-48 w-48 rounded-full blur-3xl transition-opacity duration-500 ${accent().glow} ${playing() ? "opacity-100" : "opacity-50"}`} />

      <Show when={objectUrl()} keyed>
        {(url) => (
          <audio
            ref={(el) => setAudioEl(el)}
            src={url}
            preload="auto"
            onLoadedMetadata={syncDuration}
            onDurationChange={syncDuration}
            onTimeUpdate={syncTime}
            onSeeked={syncTime}
            onPlay={(event) => {
              const el = event.currentTarget;
              if (el !== audioEl()) return;
              if (activeAudio && activeAudio !== el) activeAudio.pause();
              activeAudio = el;
              setPlaying(true);
              startTicking();
            }}
            onPlaying={(event) => {
              if (event.currentTarget !== audioEl()) return;
              setPlaying(true);
              startTicking();
            }}
            onPause={(event) => {
              const el = event.currentTarget;
              if (el !== audioEl()) return;
              setPlaying(false);
              if (!dragging()) setCurrentTime(el.currentTime);
            }}
            onEnded={(event) => {
              const el = event.currentTarget;
              if (el !== audioEl()) return;
              setPlaying(false);
              setCurrentTime(Number.isFinite(el.duration) ? el.duration : duration());
            }}
            onError={(event) => {
              const el = event.currentTarget;
              // Só conta como formato não suportado se for o elemento e a fonte atuais.
              if (el !== audioEl() || el.getAttribute("src") !== objectUrl()) return;
              const code = el.error?.code;
              if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED || code === MediaError.MEDIA_ERR_DECODE) {
                setError(true);
              }
            }}
          />
        )}
      </Show>

      {/* Cabeçalho */}
      <div class="relative flex items-center gap-3">
        <div class={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-lg ${accent().gradient} ${accent().shadow}`}>
          <Show when={playing()} fallback={<i class="fa-solid fa-music text-base" />}>
            <div class="flex h-4 items-end gap-[3px]">
              <span class="audio-eq-bar" style={{ "animation-delay": "0ms" }} />
              <span class="audio-eq-bar" style={{ "animation-delay": "-320ms" }} />
              <span class="audio-eq-bar" style={{ "animation-delay": "-640ms" }} />
              <span class="audio-eq-bar" style={{ "animation-delay": "-160ms" }} />
            </div>
          </Show>
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 items-center gap-2">
            <span class="truncate text-sm font-semibold text-gray-900 dark:text-slate-100" title={props.fileName}>{shortName()}</span>
            <Show when={props.label}>
              <span class={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${accent().chip}`}>
                <Show when={props.labelIcon}><i class={`fa-solid ${props.labelIcon} text-[10px]`} /></Show>
                {props.label}
              </span>
            </Show>
          </div>
          <div class="mt-0.5 truncate text-xs text-gray-500 dark:text-slate-400">
            <Show when={metaLine()} fallback={<span>&nbsp;</span>}>{metaLine()}</Show>
          </div>
        </div>
        <div class="hidden shrink-0 text-right font-mono text-xs tabular-nums text-gray-500 sm:block dark:text-slate-400">
          <span class="text-gray-900 dark:text-slate-100">{formatTime(currentTime())}</span>
          <span class="mx-1 opacity-50">/</span>
          {formatTime(duration())}
        </div>
      </div>

      {/* Forma de onda */}
      <div class="relative mt-4">
        <Show when={!props.loading && !props.src}>
          <div class="flex h-16 items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 text-sm text-gray-400 dark:border-slate-700 dark:text-slate-500">
            <i class="fa-solid fa-volume-xmark" />
            {t("audio").unavailable}
          </div>
        </Show>

        <div
          ref={waveRef}
          class="relative h-16 touch-none select-none"
          classList={{
            "hidden": !props.loading && !props.src,
            "cursor-pointer": ready() && duration() > 0,
            "animate-pulse": Boolean(props.loading) || decoding(),
          }}
          onPointerDown={onWavePointerDown}
          onPointerMove={onWavePointerMove}
          onPointerUp={onWavePointerUp}
          onPointerCancel={() => setDragging(false)}
          onLostPointerCapture={() => setDragging(false)}
          onPointerLeave={() => setHoverRatio(null)}
        >
          <div class="absolute inset-0 flex items-center gap-[2px]">
            <For each={bars()}>
              {(height) => (
                <div class="flex-1 rounded-full bg-gray-300 transition-[height] duration-300 dark:bg-slate-700/80"
                  style={{ height: `${height * 100}%` }} />
              )}
            </For>
          </div>

          <Show when={objectUrl()}>
            {/* Parte já tocada, recortada sobre a mesma forma de onda */}
            <div class="pointer-events-none absolute inset-0" style={{ "clip-path": `inset(0 ${(1 - progress()) * 100}% 0 0)` }}>
              <div class="absolute inset-0 flex items-center gap-[2px]">
                <For each={bars()}>
                  {(height) => (
                    <div class={`flex-1 rounded-full bg-gradient-to-t ${accent().gradient}`} style={{ height: `${height * 100}%` }} />
                  )}
                </For>
              </div>
            </div>

            <Show when={hoverRatio() !== null && duration() > 0}>
              <div class="pointer-events-none absolute inset-y-0 w-px bg-gray-400/70 dark:bg-slate-400/60" style={{ left: `${hoverRatio()! * 100}%` }}>
                <div class="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-gray-900 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-white shadow dark:bg-slate-100 dark:text-slate-900">
                  {formatTime(hoverRatio()! * duration())}
                </div>
              </div>
            </Show>

            <Show when={currentTime() > 0}>
              <div class={`pointer-events-none absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full ${accent().playhead}`} style={{ left: `${progress() * 100}%` }}>
                <div class={`absolute -top-1 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full ring-2 ring-white dark:ring-slate-900 ${accent().playhead}`} />
              </div>
            </Show>
          </Show>
        </div>

        <Show when={error() && props.src}>
          <p class="mt-2 flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
            <i class="fa-solid fa-triangle-exclamation" />
            {t("audio").unsupported}
          </p>
        </Show>
        <Show when={props.loading}>
          <p class="mt-2 text-center text-xs text-gray-400 dark:text-slate-500">
            <i class="fa-solid fa-spinner mr-1.5 animate-spin" />
            {t("audio").loading}
          </p>
        </Show>
      </div>

      {/* Controles */}
      <div class="relative mt-3 flex items-center gap-2">
        <div class="flex flex-1 items-center gap-1">
          <button type="button" class={`${iconBase} min-w-[2.75rem] px-2.5 font-mono text-xs font-semibold tabular-nums`}
            disabled={!ready()} title={t("audio").speed} onClick={cycleSpeed}
            classList={{ [accent().active]: speed() !== 1 }}>
            {speed()}x
          </button>
          <button type="button" class={iconButton} disabled={!ready()} title={t("audio").loop}
            classList={{ [accent().active]: loop() }} onClick={() => setLoop(value => !value)}>
            <i class="fa-solid fa-repeat text-sm" />
          </button>
        </div>

        <div class="flex items-center gap-1.5">
          <button type="button" class={iconButton} disabled={!ready()} title={t("audio").rewind} onClick={() => skip(-5)}>
            <i class="fa-solid fa-rotate-left text-sm" />
          </button>
          <button
            type="button"
            disabled={!ready()}
            title={playing() ? t("audio").pause : t("audio").play}
            onClick={() => void toggle()}
            class={`flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br text-white shadow-lg transition-all hover:scale-105 hover:brightness-110 active:scale-95 disabled:pointer-events-none disabled:opacity-40 ${accent().gradient} ${accent().shadow}`}
          >
            <i class={`fa-solid ${playing() ? "fa-pause" : "fa-play translate-x-[1px]"} text-base`} />
          </button>
          <button type="button" class={iconButton} disabled={!ready()} title={t("audio").forward} onClick={() => skip(5)}>
            <i class="fa-solid fa-rotate-right text-sm" />
          </button>
        </div>

        <div class="flex flex-1 items-center justify-end gap-1">
          <span class="mr-1 font-mono text-xs tabular-nums text-gray-500 sm:hidden dark:text-slate-400">
            {formatTime(currentTime())}
          </span>
          <button type="button" class={iconButton} disabled={!ready()}
            title={muted() ? t("audio").unmute : t("audio").mute} onClick={() => setMuted(value => !value)}>
            <i class={`fa-solid ${volumeIcon()} text-sm`} />
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            aria-label={t("audio").volume}
            title={`${t("audio").volume}: ${Math.round((muted() ? 0 : volume()) * 100)}%`}
            disabled={!ready()}
            value={muted() ? 0 : volume()}
            onInput={(event) => {
              const value = Number(event.currentTarget.value);
              setVolume(value);
              setMuted(value === 0);
            }}
            class={`hidden h-1 w-20 cursor-pointer disabled:opacity-40 md:block ${accent().range}`}
          />
        </div>
      </div>
    </div>
  );
}
