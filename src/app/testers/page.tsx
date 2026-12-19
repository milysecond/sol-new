"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeft, ArrowRight, Check, ExternalLink, Upload, Wallet } from "lucide-react";
import { useWallet } from "@/lib/wallet-context";
import { PageShell } from "@/components/page-shell";
import { btnPrimary, btnSecondary } from "@/lib/ui-buttons";
import {
  TESTERS_LIMITS,
  VIDEO_TYPES,
  normalizeEmail,
  normalizeFeedback,
  normalizeVideoUrl,
  normalizeWallet,
  normalizeXHandle,
} from "@/lib/testers";

type StepId = "intro" | "passkey" | "reward" | "email" | "x" | "tag" | "feedback" | "video" | "done";
const STEPS: StepId[] = ["intro", "passkey", "reward", "email", "x", "tag", "feedback", "video"];

type Uploaded = { key: string; url: string; name: string; size: number };

const short = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a);

const inputCls =
  "w-full rounded-2xl border-2 border-black/10 dark:border-white/15 bg-transparent px-4 py-3.5 text-lg sm:text-xl outline-none focus:border-black dark:focus:border-white transition placeholder:text-gray-400 dark:placeholder:text-white/30";

function Question({ n, title, hint, children }: { n: number; title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (  <div className="flex flex-col gap-5">
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 text-sm font-semibold text-orange-500">
        {n} <ArrowRight size={14} />
      </div>
      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight leading-snug">{title}</h2>
      {hint && <div className="text-base text-gray-500 dark:text-white/60">{hint}</div>}
    </div>
    {children}
  </div>
  );
}

export default function TestersPage() {
  const reduce = useReducedMotion();
  const { wallets, publicKey, walletKind } = useWallet();

  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [passkey, setPasskey] = useState("");
  const [reward, setReward] = useState("");
  const [sameAsPasskey, setSameAsPasskey] = useState(false);
  const [email, setEmail] = useState("");
  const [xHandle, setXHandle] = useState("");
  const [canTagOnX, setCanTagOnX] = useState<boolean | null>(null);
  const [feedback, setFeedback] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [uploaded, setUploaded] = useState<Uploaded | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [website, setWebsite] = useState(""); // honeypot
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const passkeyWallets = useMemo(() => {
    const set = new Set<string>();
    for (const w of wallets || []) if (w?.pubkey && normalizeWallet(w.pubkey)) set.add(w.pubkey);
    if (publicKey && walletKind === "passkey" && normalizeWallet(publicKey)) set.add(publicKey);
    return Array.from(set);
  }, [wallets, publicKey, walletKind]);

  const current = STEPS[step];
  const questionCount = STEPS.length - 1;
  const progress = current === "done" ? 1 : Math.min(1, step / questionCount);

  const validate = useCallback(
    (id: StepId): string | null => {
      switch (id) {
        case "passkey":
          return normalizeWallet(passkey) ? null : "Enter a valid Solana wallet address (or tap your sol.new wallet above).";
        case "reward":
          return normalizeWallet(sameAsPasskey ? passkey : reward) ? null : "Enter a valid Solana wallet address for your reward.";
        case "email":
          return normalizeEmail(email) ? null : "Enter a valid email address.";
        case "x":
          return normalizeXHandle(xHandle) ? null : "Enter your X handle, like @yourname.";
        case "tag":
          return canTagOnX === null ? "Please pick Yes or No." : null;
        case "feedback":
          return normalizeFeedback(feedback) ? null : "Please write a little feedback (at least 3 characters).";
        case "video": {
          if (uploadPct !== null) return "Please wait for your video to finish uploading.";
          if (uploaded) return null;
          if (!videoUrl.trim()) return "Paste a video link or upload your testing video.";
          return normalizeVideoUrl(videoUrl) ? null : "Enter a valid video link (https://…).";
        }
        default:
          return null;
      }
    },
    [passkey, reward, sameAsPasskey, email, xHandle, canTagOnX, feedback, videoUrl, uploaded, uploadPct],
  );

  const submit = useCallback(async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/testers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passkeyWallet: normalizeWallet(passkey),
          rewardWallet: normalizeWallet(sameAsPasskey ? passkey : reward),
          email: email.trim(),
          xHandle: xHandle.trim(),
          canTagOnX: canTagOnX ?? undefined,
          feedback,
          videoUrl: videoUrl.trim() || undefined,
          videoFileKey: uploaded?.key,
          website,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string; duplicate?: boolean };
      if (res.ok || (res.status === 409 && data.duplicate)) {
        setSubmissionId(data.id ?? null);
        setDir(1);
        setStep(STEPS.length); // done
        return;
      }
      setError(data.error || "Something went wrong. Please try again.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }, [passkey, reward, sameAsPasskey, email, xHandle, canTagOnX, feedback, videoUrl, uploaded, website]);

  const next = useCallback(() => {
    if (submitting) return;
    const err = validate(current);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    if (current === "passkey") setPasskey(normalizeWallet(passkey) || passkey);
    if (current === "reward" && !sameAsPasskey) setReward(normalizeWallet(reward) || reward);
    if (current === "x") setXHandle(normalizeXHandle(xHandle) || xHandle);
    if (current === "video") {
      void submit();
      return;
    }
    setDir(1);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }, [current, validate, submitting, submit, passkey, reward, sameAsPasskey, xHandle]);

  const pickTag = useCallback(
    (v: boolean) => {
      setCanTagOnX(v);
      setError(null);
      setDir(1);
      setStep((s) => Math.min(s + 1, STEPS.length - 1));
    },
    [],
  );

  const back = useCallback(() => {
    setError(null);
    setDir(-1);
    setStep((s) => Math.max(0, s - 1));
  }, []);

  // Enter advances (Shift+Enter makes a newline in the feedback box).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (current === "tag" && !e.metaKey && !e.ctrlKey && !e.altKey && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA"))) {
        const k = e.key.toLowerCase();
        if (k === "y" || k === "n") {
          e.preventDefault();
          pickTag(k === "y");
          return;
        }
      }
      if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey) return;
      if (t && (t.tagName === "BUTTON" || t.tagName === "A")) return;
      if (current === "done" || step >= STEPS.length) return;
      e.preventDefault();
      next();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, current, step, pickTag]);

  const uploadFile = (file: File) => {
    setUploadErr(null);
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const okType = Boolean(VIDEO_TYPES[file.type]) || (!file.type && ["mp4", "mov", "webm", "m4v"].includes(ext));
    if (!okType) {
      setUploadErr("Please choose an MP4, MOV, or WebM video.");
      return;
    }
    if (file.size > TESTERS_LIMITS.videoMaxBytes) {
      setUploadErr("That video is over 50 MB. Please paste a video link instead (Drive, iCloud, Loom…).");
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/testers/video");
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setUploadPct(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      setUploadPct(null);
      let data: { key?: string; url?: string; error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.key && data.url) {
        setUploaded({ key: data.key, url: data.url, name: file.name, size: file.size });
        setError(null);
      } else {
        setUploadErr(data.error || "Upload failed. Please try again or paste a video link.");
      }
    };
    xhr.onerror = () => {
      setUploadPct(null);
      setUploadErr("Upload failed. Please try again or paste a video link.");
    };
    setUploadPct(0);
    xhr.send(file);
  };

  const variants = reduce
    ? { enter: { opacity: 0 }, center: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        enter: (d: number) => ({ opacity: 0, y: d > 0 ? 40 : -40 }),
        center: { opacity: 1, y: 0 },
        exit: (d: number) => ({ opacity: 0, y: d > 0 ? -40 : 40 }),
      };

  const isDone = step >= STEPS.length;
  const num = Math.max(1, step);


  return (
    <PageShell max="xl">
      {/* Progress bar */}
      <div className="fixed left-0 right-0 top-0 z-40 h-1 bg-black/5 dark:bg-white/10" aria-hidden>
        <motion.div
          className="h-full bg-orange-500"
          initial={false}
          animate={{ width: `${(isDone ? 1 : progress) * 100}%` }}
          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 300, damping: 34 }}
        />
      </div>

      <div className="min-h-[70dvh] flex flex-col justify-center">
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={isDone ? "done" : current}
            custom={dir}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={reduce ? { duration: 0.12 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="w-full"
          >
            {current === "intro" && !isDone && (
              <div className="flex flex-col gap-6">
                <h1 className="text-3xl sm:text-5xl font-bold tracking-tight">Test sol.new, get rewarded</h1>
                <p className="text-lg text-gray-600 dark:text-white/70">
                  Thanks for helping test sol.new. This takes about 2 minutes. We&apos;ll ask for your passkey wallet,
                  where to send your reward, how to reach you, your feedback, and a short video of you testing.
                </p>
                <div>
                  <button type="button" onClick={next} className={btnPrimary} data-testid="testers-start">
                    Start <ArrowRight size={18} />
                  </button>
                  <p className="mt-3 text-sm text-gray-400 dark:text-white/40">
                    press <kbd className="font-semibold">Enter ↵</kbd>
                  </p>
                </div>
              </div>
            )}

            {current === "passkey" && (
              <Question
                n={1}
                title="What is your sol.new passkey wallet address?"
                hint="The Face ID wallet you created on sol.new."
              >
                {passkeyWallets.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {passkeyWallets.map((pk) => (
                      <button
                        key={pk}
                        type="button"
                        onClick={() => {
                          setPasskey(pk);
                          setError(null);
                        }}
                        className={`${btnSecondary} justify-start w-full sm:w-auto ${passkey === pk ? "ring-2 ring-orange-500" : ""}`}
                        data-testid="testers-use-passkey"
                      >
                        <Wallet size={18} />
                        <span>Use my sol.new passkey wallet</span>
                        <span className="font-mono text-sm opacity-70">{short(pk)}</span>
                        {passkey === pk && <Check size={18} className="text-orange-500" />}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  autoFocus
                  value={passkey}
                  onChange={(e) => {
                    setPasskey(e.target.value);
                    setError(null);
                  }}
                  placeholder="Paste your passkey wallet address"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className={`${inputCls} font-mono text-base sm:text-lg`}
                  aria-label="Passkey wallet address"
                  data-testid="testers-passkey-input"
                />
                <a
                  href="/wallet"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 dark:text-white/70 underline underline-offset-4 w-fit"
                >
                  Don&apos;t have one yet? Create your passkey wallet <ExternalLink size={14} />
                </a>
              </Question>
            )}

            {current === "reward" && (
              <Question n={2} title="Which Solana wallet should we send your reward to?" hint="Any Solana wallet address works.">
                <button
                  type="button"
                  onClick={() => {
                    const v = !sameAsPasskey;
                    setSameAsPasskey(v);
                    if (v) setReward(normalizeWallet(passkey) || passkey);
                    setError(null);
                  }}
                  className={`${btnSecondary} justify-start w-full sm:w-auto ${sameAsPasskey ? "ring-2 ring-orange-500" : ""}`}
                  aria-pressed={sameAsPasskey}
                  data-testid="testers-same-wallet"
                >
                  <span
                    className={`h-5 w-5 rounded-md border flex items-center justify-center ${sameAsPasskey ? "bg-orange-500 border-orange-500 text-white" : "border-black/20 dark:border-white/30"}`}
                  >
                    {sameAsPasskey && <Check size={14} />}
                  </span>
                  Same as my passkey wallet
                  <span className="font-mono text-sm opacity-70">{short(normalizeWallet(passkey) || passkey)}</span>
                </button>
                {!sameAsPasskey && (
                  <input
                    autoFocus
                    value={reward}
                    onChange={(e) => {
                      setReward(e.target.value);
                      setError(null);
                    }}
                    placeholder="Paste reward wallet address"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className={`${inputCls} font-mono text-base sm:text-lg`}
                    aria-label="Reward wallet address"
                    data-testid="testers-reward-input"
                  />
                )}
              </Question>
            )}

            {current === "email" && (
              <Question n={3} title="What is your email address?">
                <input
                  autoFocus
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError(null);
                  }}
                  placeholder="name@example.com"
                  className={inputCls}
                  aria-label="Email address"
                  data-testid="testers-email-input"
                />
              </Question>
            )}

            {current === "x" && (
              <Question n={4} title="What is your X (Twitter) account?">
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xl text-gray-400 dark:text-white/40">@</span>
                  <input
                    autoFocus
                    value={xHandle.replace(/^@+/, "")}
                    onChange={(e) => {
                      setXHandle(e.target.value);
                      setError(null);
                    }}
                    onBlur={() => {
                      const n = normalizeXHandle(xHandle);
                      if (n) setXHandle(n);
                    }}
                    placeholder="yourname"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className={`${inputCls} pl-10`}
                    aria-label="X handle"
                    data-testid="testers-x-input"
                  />
                </div>
              </Question>
            )}

            {current === "tag" && (
              <Question
                n={5}
                title="Can we tag you publicly on X to say thanks?"
                hint="We&apos;ll only mention your X handle if you say yes."
              >
                <div className="flex flex-col sm:flex-row gap-3" role="radiogroup" aria-label="Can we tag you publicly on X to say thanks?">
                  {(
                    [
                      { v: true, label: "Yes, tag me on X", key: "Y", testid: "testers-tag-yes" },
                      { v: false, label: "No, keep it private", key: "N", testid: "testers-tag-no" },
                    ] as const
                  ).map((o) => {
                    const selected = canTagOnX === o.v;
                    return (
                      <button
                        key={o.key}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => pickTag(o.v)}
                        className={`${btnSecondary} justify-start w-full sm:w-auto ${selected ? "ring-2 ring-orange-500" : ""}`}
                        data-testid={o.testid}
                      >
                        <span
                          className={`h-6 w-6 shrink-0 rounded-md border text-xs font-bold flex items-center justify-center ${
                            selected ? "bg-orange-500 border-orange-500 text-white" : "border-black/20 dark:border-white/30"
                          }`}
                        >
                          {selected ? <Check size={14} /> : o.key}
                        </span>
                        {o.label}
                      </button>
                    );
                  })}
                </div>
              </Question>
            )}

            {current === "feedback" && (
              <Question n={6} title="How did testing go?" hint="What worked, any bugs you hit, and suggestions.">
                <textarea
                  autoFocus
                  rows={6}
                  value={feedback}
                  maxLength={TESTERS_LIMITS.feedbackMax}
                  onChange={(e) => {
                    setFeedback(e.target.value);
                    setError(null);
                  }}
                  placeholder="Type your feedback here…"
                  className={`${inputCls} resize-y text-base sm:text-lg`}
                  aria-label="Feedback"
                  data-testid="testers-feedback-input"
                />
                <p className="text-sm text-gray-400 dark:text-white/40">
                  <kbd className="font-semibold">Shift + Enter</kbd> for a new line
                </p>
              </Question>
            )}

            {current === "video" && (
              <Question
                n={7}
                title="Share a video of you testing"
                hint="Paste a link (Loom, YouTube, X, Google Drive, iCloud, Dropbox…) or upload the file."
              >
                <input
                  value={videoUrl}
                  onChange={(e) => {
                    setVideoUrl(e.target.value);
                    setError(null);
                  }}
                  placeholder="https://www.loom.com/share/…"
                  inputMode="url"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className={`${inputCls} text-base sm:text-lg`}
                  aria-label="Video link"
                  data-testid="testers-video-url"
                />
                <div className="flex items-center gap-3 text-sm text-gray-400 dark:text-white/40">
                  <span className="h-px flex-1 bg-black/10 dark:bg-white/10" /> or <span className="h-px flex-1 bg-black/10 dark:bg-white/10" />
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) uploadFile(f);
                    e.target.value = "";
                  }}
                  data-testid="testers-video-file"
                />
                {uploaded ? (
                  <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/5 px-4 py-3" data-testid="testers-video-uploaded">
                    <Check size={18} className="text-emerald-500 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{uploaded.name}</p>
                      <p className="text-sm text-gray-500 dark:text-white/50">{(uploaded.size / 1024 / 1024).toFixed(1)} MB uploaded</p>
                    </div>
                    <button type="button" className="text-sm underline" onClick={() => setUploaded(null)}>
                      Remove
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploadPct !== null}
                    className={`${btnSecondary} w-full sm:w-auto`}
                    data-testid="testers-video-upload"
                  >
                    <Upload size={18} /> Upload a video (MP4, MOV, WebM · max 50 MB)
                  </button>
                )}
                {uploadPct !== null && (
                  <div className="flex flex-col gap-1.5" data-testid="testers-video-progress">
                    <div className="h-2 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                      <div className="h-full bg-orange-500 transition-[width]" style={{ width: `${uploadPct}%` }} />
                    </div>
                    <p className="text-sm text-gray-500 dark:text-white/50">Uploading… {uploadPct}%</p>
                  </div>
                )}
                {uploadErr && <p className="text-sm text-red-500">{uploadErr}</p>}
                <p className="text-xs text-gray-400 dark:text-white/40">If you share a link, make sure it&apos;s viewable by anyone with the link.</p>
              </Question>
            )}

            {isDone && (
              <div className="flex flex-col items-start gap-5" data-testid="testers-done">
                <div className="h-14 w-14 rounded-full bg-emerald-500 text-white flex items-center justify-center">
                  <Check size={30} />
                </div>
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">Thank you!</h2>
                <p className="text-lg text-gray-600 dark:text-white/70">
                  We got your submission. We&apos;ll review your video and feedback and send your reward to your reward wallet.
                </p>
                {submissionId && (
                  <p className="text-sm text-gray-400 dark:text-white/40">
                    Reference: <span className="font-mono">{submissionId.slice(0, 8)}</span>
                  </p>
                )}
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        {/* Honeypot */}
        <input
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          className="hidden"
          aria-hidden
          name="website"
        />

        {!isDone && current !== "intro" && (
          <div className="mt-8 flex flex-col gap-3">
            {error && (
              <p className="text-sm text-red-500" role="alert" data-testid="testers-error">
                {error}
              </p>
            )}
            <div className="flex items-center gap-3">
              <button type="button" onClick={back} className={btnSecondary} aria-label="Back" data-testid="testers-back">
                <ArrowLeft size={18} /> <span className="hidden sm:inline">Back</span>
              </button>
              <button type="button" onClick={next} disabled={submitting} className={btnPrimary} data-testid="testers-continue">
                {current === "video" ? (submitting ? "Sending…" : "Submit") : "Continue"}
                {!submitting && <ArrowRight size={18} />}
              </button>
              <span className="hidden sm:inline text-sm text-gray-400 dark:text-white/40">
                press <kbd className="font-semibold">Enter ↵</kbd>
              </span>
            </div>
          </div>
        )}
        {!isDone && current === "intro" && error && <p className="mt-4 text-sm text-red-500">{error}</p>}

        {!isDone && (
          <p className="mt-10 text-xs text-gray-400 dark:text-white/40">
            {current === "intro" ? "" : `${num} of ${questionCount}`}
          </p>
        )}
      </div>
    </PageShell>
  );
}
