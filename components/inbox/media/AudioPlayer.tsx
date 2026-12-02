"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@/hooks/i18n/useT";

import { toast } from "sonner";

import { CircleNotch, Pause, Play } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

import { MediaUnavailable } from "./MediaUnavailable";
import { mediaSrc } from "./media-utils";

const RATES = [1, 1.5, 2] as const;

const CONVERTIBLES = new Set(["audio/ogg", "audio/webm", "audio/opus"]);

function convertible(mime: string | null | undefined): boolean {
  return CONVERTIBLES.has((mime ?? "").split(";")[0]!.trim().toLowerCase());
}

function playsWithCertainty(el: HTMLAudioElement, mime: string): boolean {
  const withCodec = mime.includes("codecs") ? mime : `${mime}; codecs="opus"`;
  return el.canPlayType(withCodec) === "probably";
}

const withoutEnrollment = () => () => {};

function fmt(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

interface Props {
  messageId: string;
  isOutbound: boolean;
  src?: string;
  mime?: string | null;
}

export function AudioPlayer({ messageId, isOutbound, src, mime }: Props) {
  const t = useT();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [rateIdx, setRateIdx] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorEnabledConversion, setErrorEnabledConversion] = useState(false);
  const blobRef = useRef<string | null>(null);
  const canConvert = !src && convertible(mime);
  const response = useSyncExternalStore(
    withoutEnrollment,
    () => (canConvert && mime ? document.createElement("audio").canPlayType(mime) : "nao-se-aplica"),
    () => null,
  );
  const conversion = errorEnabledConversion || response === "";

  useEffect(
    () => () => {
      if (blobRef.current) URL.revokeObjectURL(blobRef.current);
    },
    [],
  );

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const onTime = () => setCurrent(el.currentTime);
    const onMeta = () => setDuration(el.duration);
    const onEnded = () => setPlaying(false);
    const onError = () => {
      const alreadyConverted = blobRef.current && el.src === blobRef.current;
      if (canConvert && mime && !alreadyConverted && !playsWithCertainty(el, mime)) setErrorEnabledConversion(true);
      else setFailed(true);
    };
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("durationchange", onMeta);
    el.addEventListener("ended", onEnded);
    el.addEventListener("error", onError);
    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("durationchange", onMeta);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("error", onError);
    };
  }, [canConvert, mime]);

  if (failed) return <MediaUnavailable kind="Audio" className="h-12 w-60" />;

  // ponytail: OGG streams report Infinity at loadedmetadata; self-heal when refined
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;

  const playLocal = (el: HTMLAudioElement) =>
    el.play().then(
      () => setPlaying(true),
      () => setPlaying(false),
    );

  const playConverted = async (el: HTMLAudioElement) => {
    el.play().catch(() => {});
    setLoading(true);
    try {
      const responseLocal = await fetch(`${mediaSrc(messageId)}?formato=aac`, { cache: "no-store" });
      if (responseLocal.status === 429 || responseLocal.status === 503) {
        toast.warning(t("Too many audio conversions in a row. Try again in a minute."));
        return;
      }
      if (!responseLocal.ok) throw new Error(String(responseLocal.status));
      blobRef.current = URL.createObjectURL(await responseLocal.blob());
    } catch {
      setFailed(true);
      return;
    } finally {
      setLoading(false);
    }
    el.src = blobRef.current;
    if (RATES[rateIdx] !== 1) el.playbackRate = RATES[rateIdx]!;
    await playLocal(el);
  };

  const toggle = () => {
    const el = audioRef.current;
    if (!el || loading) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else if (conversion && !blobRef.current) {
      void playConverted(el);
    } else {
      void playLocal(el);
    }
  };

  const cycleRate = () => {
    const next = (rateIdx + 1) % RATES.length;
    setRateIdx(next);
    if (audioRef.current) audioRef.current.playbackRate = RATES[next]!;
  };

  const seek = (value: number) => {
    if (audioRef.current) audioRef.current.currentTime = value;
    setCurrent(value);
  };

  return (
    <div className="flex w-60 items-center gap-2 py-1">
      <audio
        ref={audioRef}
        src={response === null || conversion ? undefined : (src ?? mediaSrc(messageId))}
        preload="metadata"
      />
      <button
        type="button"
        aria-label={playing ? t("Pause audio") : t("Play audio")}
        aria-busy={loading || undefined}
        onClick={toggle}
        className={cn(
          "flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors lg:h-9 lg:w-9",
          isOutbound
            ? "bg-primary-foreground/20 text-primary-foreground hover:bg-primary-foreground/30"
            : "bg-primary/10 text-primary hover:bg-primary/20",
        )}
      >
        {loading ? (
          <CircleNotch size={16} weight="bold" className="motion-safe:animate-spin" aria-hidden />
        ) : playing ? (
          <Pause size={16} weight="fill" aria-hidden />
        ) : (
          <Play size={16} weight="fill" aria-hidden />
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <input
          type="range"
          aria-label={t("Audio progress")}
          aria-valuetext={`${fmt(current)} ${t("of")} ${fmt(safeDuration)}`}
          min="0"
          max={String(safeDuration || 1)}
          step="0.1"
          value={current}
          onChange={(e) => seek(Number(e.target.value))}
          className="h-1 w-full cursor-pointer accent-current"
        />
        <span className="text-[10px] tabular-nums opacity-70">
          {fmt(current)} / {fmt(safeDuration)}
        </span>
      </div>
      <button
        type="button"
        aria-label={`${t("Playback speed")}: ${RATES[rateIdx]}x`}
        onClick={cycleRate}
        className="flex min-h-11 min-w-11 shrink-0 items-center justify-center lg:min-h-0 lg:min-w-0"
      >
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums transition-colors",
            isOutbound
              ? "bg-primary-foreground/20 text-primary-foreground"
              : "bg-primary/10 text-primary",
          )}
        >
          {RATES[rateIdx]}x
        </span>
      </button>
    </div>
  );
}
