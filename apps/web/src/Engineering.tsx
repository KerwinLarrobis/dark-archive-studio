import { useState, useRef, useEffect } from "react";
import { cases, type CaseStudy } from "./cases.js";
import "./engineering.css";

const stages = [
  [
    "Intake",
    "Brief + archive",
    "A structured JSON brief supplies ordered beats. Studio validates the brief and identifies photographs and clips by their bytes. Source annotations supply historical context.",
    "Only spoken lines enter narration. Editorial instructions stay separate.",
  ],
  [
    "Vision",
    "Florence-2 · CLIP",
    "Python runs quantized CLIP ViT-B/32 in ONNX Runtime. A separate Node worker runs Florence-2-base-ft with Transformers.js. Windows OCR, OpenCV and Pillow locate text, faces and areas of interest. Current builds also test montage boundaries, score extracted panels separately and match shared photographic details with SIFT and geometric verification.",
    "TypeScript consumes structured observations. A caption can corroborate a match but cannot establish identity.",
  ],
  [
    "Editorial",
    "Coverage + sequence",
    "The planner separates what a photograph shows from what its text discusses. It checks source restrictions and reserves meaningful exposure for required originals across the narrated story before composing the selected edit. Optional views complement those reservations at suitable spoken cues.",
    "The planner budgets independent reading time after each entrance. A bounded editorial recovery pass compares alternative shot boundaries, photographic paths and graphic timings against the complete narration-aligned composition. Supporting photographs can retain their reached framing when they become the lead.",
  ],
  [
    "Speech",
    "Voice + alignment",
    "An exact script, voice, model and settings match can reuse narration. New ElevenLabs speech requires authorization. Vosk small English or cached provider timestamps anchor beats and captions to a 30 fps grid.",
    "Timing feeds both camera planning and the music envelope. Reusing speech avoids another generation request.",
  ],
  [
    "Score",
    "Analysis + mix",
    "Cached NumPy measurements describe energy, spectral change and speech-band overlap. The planner combines passage scores with editorial music profiles across the narration.",
    "FFmpeg carves space around the voice and ducks the bed gently. The music continues under the final words.",
  ],
  [
    "Delivery",
    "FFmpeg + QA",
    "Studio checks framing, movement and coverage before rendering and verifies decoded photographs and transitions afterwards. Recoverable verification failures can trigger a corrected edit and another full check. Project records preserve the original decision, attempted repairs and final evidence.",
    "A matching edit and renderer can reuse encoded picture. The Isdal replay reproduced the same final file byte for byte.",
  ],
];
function Captions({ base }: { base: string }) {
  return (
    <track
      kind="captions"
      src={base + "film.vtt"}
      srcLang="en"
      label="English"
    />
  );
}
function bounds(r: { x: number; y: number; width: number; height: number }) {
  return {
    left: r.x * 100 + "%",
    top: r.y * 100 + "%",
    width: r.width * 100 + "%",
    height: r.height * 100 + "%",
  };
}
function Archive({
  evidence,
  jump,
}: {
  evidence: CaseStudy;
  jump: (frame: number) => void;
}) {
  const { shots, notes, base, caution } = evidence;
  const [index, choose] = useState(0),
    [id, inspect] = useState(shots[0]!.selected),
    [mode, toggle] = useState("Objects");
  const shot = shots[index]!,
    note = notes[index]!,
    a = evidence.photos[id - 1]!,
    c = shot.candidates.find((x) => x.id === id)!;
  const crop = a.regions
    .filter((r) => r.scores[index] != null)
    .sort((x, y) => y.scores[index]! - x.scores[index]!)[0];
  return (
    <section id="archive">
      <small>01　 /　 Computer vision</small>
      <h2>Which picture tells the story?</h2>
      <nav>
        {notes.map(([title], i) => (
          <button
            key={title}
            aria-pressed={index === i}
            onClick={() => {
              choose(i);
              inspect(shots[i]!.selected);
            }}
          >
            {title}
          </button>
        ))}
      </nav>
      <blockquote>“{note[1]}”</blockquote>
      <div className="bench">
        <div>
          <div className="light">
            <div
              style={{
                aspectRatio: c.width + "/" + c.height,
                width: "min(100%, calc(var(--photo-height, 42vh) * " + c.width / c.height + "))",
              }}
            >
              <img
                src={base + id + ".jpg"}
                alt={"Archive source " + id + ". " + a.caption}
              />
              {mode === "Objects" &&
                a.objects.map((o, i) => <i key={i} style={bounds(o.region)} />)}
              {mode === "Region" && crop && <i style={bounds(crop.region)} />}
            </div>
          </div>
          <nav>
            {["Original", "Objects", "Region"].map((m) => (
              <button
                key={m}
                aria-pressed={mode === m}
                onClick={() => toggle(m)}
              >
                {m}
              </button>
            ))}
          </nav>
          <p>
            {mode === "Objects"
              ? "Florence detections · " +
                (Array.from(new Set(a.objects.map((o) => o.label)), (label) => {
                  const count = a.objects.filter(
                    (o) => o.label === label,
                  ).length;
                  return count > 1 ? count + " × " + label : label;
                }).join(", ") || "No boxes")
              : mode === "Region"
                ? crop
                  ? "Best measured " +
                    crop.kind +
                    " crop · " +
                    crop.scores[index]!.toFixed(3)
                  : "No measured crop"
                : "Source " +
                  id +
                  " · " +
                  c.width +
                  " × " +
                  c.height +
                  " · safe zoom " +
                  c.zoom +
                  "×"}
          </p>
          {id === caution?.source && <p>{caution.text}</p>}
          <small>Florence-2　 /　 {evidence.florence}</small>
          <p>{a.caption}</p>
          <p>
            Windows OCR · {a.ocr.join(" / ") || "No readable lines"}
            {mode !== "Original" && <> · {c.width} × {c.height} px　/　Safe zoom {c.zoom}×</>}
          </p>
        </div>
        <div>
          <small>CLIP　 /　 Subject similarity</small>
          <p>{evidence.edits[index]!.reason.match(/“[^”]+”/)?.[0]}</p>
          {shot.candidates.map((x) => (
            <button
              key={x.id}
              className="rank"
              aria-pressed={id === x.id}
              onClick={() => {
                inspect(x.id);
                if (innerWidth <= 800)
                  document
                    .querySelector(".light")
                    ?.scrollIntoView({ block: "center" });
              }}
            >
              <img src={base + x.id + ".jpg"} alt="" />
              {x.id}
              <span>
                <b
                  style={{
                    width:
                      Math.max(0, x.score / shot.candidates[0]!.score) * 100 +
                      "%",
                  }}
                />
              </span>
              {x.score.toFixed(3)}
              {x.id === shot.selected ? " ◆" : ""}
            </button>
          ))}
          <p>
            ◆ Edited primary · source {shot.selected}. Bars scale to the leading
            score across all inputs, including potentially ineligible images.
          </p>
          <details>
            <summary>How to read a match</summary>
            <p>
              CLIP maps text and pixels to vectors. Cosine similarity measures
              how closely their directions align. A crop can match better than
              the entire image. Neither score establishes probability, date or
              identity.
            </p>
            <p>
              {evidence.history} The editor also weighs source restrictions,
              framing and later coverage. The saved plan records the outcome but
              cannot isolate every rejected alternative.
            </p>
          </details>
        </div>
      </div>
      <a href="#cut" onClick={() => jump(shot.start)}>
        Watch this composition ↘
      </a>
    </section>
  );
}
function Cut({
  player,
  evidence,
}: {
  evidence: CaseStudy;
  player: React.RefObject<HTMLVideoElement | null>;
}) {
  const { shots, notes, base, fps, preview, envelope } = evidence;
  const frames = shots.at(-1)!.end;
  const scale = (600 * fps) / frames;
  const high = Math.max(...envelope.map((e) => e.value));
  const range = high - Math.min(...envelope.map((e) => e.value));
  const y = (value: number) => 6 + (30 * (high - value)) / (range || 1);
  const [time, set] = useState(preview);
  const frame = Math.min(frames - 1, Math.floor(time * fps + 0.0001)),
    index = shots.findIndex((s) => frame < s.end);
  const s = shots[index]!,
    edit = evidence.edits[index]!,
    note = notes[index]!;
  function seek(f: number) {
    if (player.current) {
      player.current.currentTime = f / fps;
      set(f / fps);
    }
  }
  useEffect(() => {
    const film = player.current!;
    let token = 0;
    function sync() {
      set(film.currentTime);
      if (!film.paused) token = requestAnimationFrame(sync);
    }
    film.addEventListener("play", sync);
    return () => {
      film.removeEventListener("play", sync);
      cancelAnimationFrame(token);
    };
  }, [player]);
  const point = evidence.envelope.filter((e) => e.time <= time).at(-1);
  return (
    <section id="cut">
      <small>02　 /　 Sequence planning</small>
      <h2>Follow the edit.</h2>
      <div className="cut">
        <video
          ref={player}
          onPlay={() =>
            document.querySelector<HTMLVideoElement>(".opening video")?.pause()
          }
          controls
          playsInline
          aria-label="Edit inspection"
          preload="auto"
          src={base + "film.mp4#t=" + preview}
          onTimeUpdate={(e) => set(e.currentTarget.currentTime)}
        >
          <Captions base={base} />
        </video>
        <div>
          <small>
            {time.toFixed(2)} s　 /　 Frame {frame}　 ·　 {s.motion}
          </small>
          <h3>{note[2]}</h3>
          <p>{note[3]}</p>
          <div className="layers">
            {edit.layers.map((l) => (
              <button key={l.role + l.id} onClick={() => seek(l.frame)}>
                <img src={base + l.id + ".jpg"} alt={"Source " + l.id} />
                {l.role} · {(l.frame / fps).toFixed(1)}s
              </button>
            ))}
          </div>
          <p>
            {evidence.words
              .filter((w) => w.start * fps >= s.start && w.start * fps < s.end)
              .map((w) => (
                <span
                  key={w.start}
                  className={time >= w.start && time < w.end ? "spoken" : ""}
                >
                  {w.text}{" "}
                </span>
              ))}
          </p>
          <svg
            viewBox="0 0 600 62"
            role="img"
            aria-label="Music automation points above a strip of timed speech"
          >
            {evidence.words.map((w) => (
              <rect
                key={w.start}
                x={w.start * scale}
                y="44"
                width={Math.max(1, (w.end - w.start) * scale - 1)}
                height="12"
                fill="#88887e"
              />
            ))}
            {evidence.envelope.map((e) => (
              <circle
                key={e.time}
                cx={e.time * scale}
                cy={y(e.value)}
                r="3"
                fill="#e2bf87"
              />
            ))}
            <path
              d={evidence.envelope
                .map((e, i) => {
                  const prev = evidence.envelope[i - 1];
                  if (!prev) return "M0 " + y(e.value);
                  const dx = (e.time - prev.time) * scale;
                  return (
                    "c" +
                    dx * 0.4 +
                    " 0 " +
                    dx * 0.6 +
                    " " +
                    (y(e.value) - y(prev.value)) +
                    " " +
                    dx +
                    " " +
                    (y(e.value) - y(prev.value))
                  );
                })
                .join(" ")}
              fill="none"
              stroke="#e2bf87"
              strokeWidth="2"
            />
            <path
              d={"M" + time * scale + " 0v62"}
              stroke="white"
              strokeWidth="2"
            />
          </svg>
          <input
            aria-label="Film frame"
            type="range"
            min={0}
            max={frames - 1}
            value={frame}
            onChange={(e) => seek(+e.target.value)}
          />
          <nav>
            {notes.map(([n], i) => (
              <button
                key={n}
                aria-pressed={index === i}
                onClick={() => seek(shots[i]!.start)}
              >
                {n}
              </button>
            ))}
          </nav>
          <p>
            Gold shows planned music gain, grey marks spoken words.{" "}
            {evidence.recording} · last music cue {point?.value.toFixed(2)}{" "}
            {evidence.unit} at {point?.time.toFixed(1)}s.{" "}
            {evidence.unit === "gain"
              ? "Original automation values from the earlier mixer, shown on their own scale."
              : "The bed eases between cues."}
          </p>
          <details>
            <summary>Recorded decision · {s.treatment}</summary>
            <p>{edit.reason}</p>
            {evidence.productionNote && <p>{evidence.productionNote}</p>}
          </details>
        </div>
      </div>
    </section>
  );
}
export default function Engineering({navigation}:{navigation?:React.ReactNode}) {
  const [selected, select] = useState(0);
  const study = cases[selected]!;
  const { base, fps } = study;
  const player = useRef<HTMLVideoElement>(null);
  return (
    <main className="engineering">
      <header>
        <a href="./">DARK ARCHIVE</a>
        {navigation??<span>Engineering</span>}
      </header>
      <div
        className="opening"
        data-dim={study.dimBackdrop}
        style={
          {
            "--archive": "url(" + new URL(base + study.backdrop + ".jpg", document.baseURI).href + ")",
          } as React.CSSProperties
        }
      >
        <div>
          <nav className="case-picker" aria-label="Case study">
            {cases.map((item, i) => (
              <button
                key={item.base}
                aria-pressed={selected === i}
                onClick={() => select(i)}
              >
                {item.title}
              </button>
            ))}
          </nav>
          <h1>
            From archive
            <br />
            <em>to film.</em>
          </h1>
          <p>
            Give Studio a researched script and a collection of photographs. It
            finds visual matches, cuts to the voice and scores the finished
            documentary.
          </p>
          <a href="#archive">Explore the photographs ↓</a>
        </div>
        <video
          key={base}
          aria-label={study.title}
          controls
          playsInline
          preload="metadata"
          src={base + "film.mp4#t=0.6"}
          onPlay={() => player.current?.pause()}
        >
          <Captions base={base} />
        </video>
      </div>
      <Archive
        key={"archive" + base}
        evidence={study}
        jump={(frame) => {
          if (player.current) player.current.currentTime = frame / fps;
        }}
      />
      <Cut key={"cut" + base} evidence={study} player={player} />
      <section>
        <small>03　 /　 Inside Studio</small>
        <h2>Where the work happens.</h2>
        <div className="bench">
          <div>
            <h3>
              44 ms on CPU.
              <br />
              383 ms on WebGPU.
            </h3>
            <p>
              First two-view CLIP inference on the same Halifax photograph. On
              the next two images CPU took 43 / 43 ms and WebGPU took 102 / 101
              ms with some operations still on CPU.
            </p>
            <p>
              Desktop · Core i5-8400, 16 GB RAM, GTX 1050 Ti 4 GB. Node ONNX
              test, four CPU threads, uncached embeddings. WebGPU loaded faster
              (744 vs 838 ms). CPU stays the default on this machine.
            </p>
            <p>
              Florence took 11.17 and 11.06 seconds in fresh CPU runs including
              load and integrity checks. Reusing observations by content and
              model version avoids repeating inference.
            </p>
          </div>
          <div>
            <p>
              Manual research precedes the React workspace. Node and
              TypeScript coordinate specialized workers and programmed editing
              rules. ElevenLabs supplies new speech externally.
            </p>
            {stages.map(([name, sub, body, detail]) => (
              <details key={name}>
                <summary>
                  {name}　 /　 {sub}
                </summary>
                <p>{body}</p>
                <p>{detail}</p>
              </details>
            ))}
          </div>
        </div>
        <p>Production study · {study.title}　 /　 Technical portfolio and engineering analysis</p>
        <details>
          <summary>Media credits and source context</summary>
          <p>Original production media is reproduced alongside recorded model observations, rankings, editing decisions and timelines for examination of the engineering workflow. Third-party rights remain with their respective owners.</p>
          <p>
            Music: {base === "./radium-v1/" ? <a href="https://www.scottbuckley.com.au/library/undertow/">Undertow</a> : <a href="https://www.scottbuckley.com.au/library/intervention/">Intervention (No Piano Melody)</a>} by Scott Buckley, released under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. www.scottbuckley.com.au. Edited excerpt, EQ, fades and adaptive gain.
          </p>
          <p>Narration generated using <a href="https://elevenlabs.io/">ElevenLabs</a>.</p>
          {base === "./radium-v1/" && <p>Source 11: <a href="https://www.nist.gov/image/radium-girls-work">Radium girls at work, circa 1922</a>, U.S. public domain. Original cropped derivative. Source 4 has a possible match in the <a href="https://collection.sciencemuseumgroup.org.uk/objects/co8801010/daily-herald-photograph-clock-making-photographic-print">Daily Herald collection</a>, credited to Leslie Cardew / Mirrorpix and Science Museum Group; exact rights remain unconfirmed.</p>}
          <p>Additional archival source permissions are not fully documented. <a href="https://github.com/KerwinLarrobis/dark-archive-studio/blob/main/docs/showcase.md">Source context and credits ↗</a></p>
        </details>
      </section>
    </main>
  );
}







