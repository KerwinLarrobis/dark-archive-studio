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
    "Python runs quantized CLIP ViT-B/32 in ONNX Runtime. A separate Node worker runs Florence-2-base-ft with Transformers.js. Windows OCR, OpenCV and Pillow locate text, faces and areas of interest. The analysis also tests montage boundaries, scores extracted panels separately and matches shared photographic details with SIFT and geometric verification.",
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
    "A matching edit and renderer can reuse encoded picture.",
  ],
];

export default function Engineering({ navigation }: { navigation?: React.ReactNode }) {
  return (
    <main className="engineering">
      <header><a href="#top">DARK ARCHIVE</a>{navigation ?? <span>Engineering</span>}</header>
      <div id="top" className="opening" style={{background: "radial-gradient(ellipse at 76% 35%, #34372d, #141514 68%)"}}>
        <div>
          <h1>From archive<br/><em>to film.</em></h1>
          <p>Studio aligns photographs to a researched narrative, plans camera movement, synchronizes captions and scores a documentary.</p>
          <a href="#pipeline">Explore the pipeline ↓</a>
        </div>
        <div className="release-diagram">
          <small>Local production pipeline</small>
          {stages.map(([name, sub]) => <div key={name}><strong>{name}</strong><span>{sub}</span></div>)}
        </div>
      </div>
      <section id="pipeline">
        <small>Inside Studio</small>
        <h2>Where the work happens.</h2>
        <div className="bench">
          <div>
            <h3>44 ms on CPU.</h3>
            <p>First two-view CLIP inference in a three-image uncached Node ONNX desktop microbenchmark. Subsequent images took 43 and 43 ms; WebGPU took 383, 102 and 101 ms with partial CPU placement.</p>
            <p>Core i5-8400, 16 GB RAM, GTX 1050 Ti, four CPU threads. This measures inference only. Florence fresh CPU runs took 11.17 and 11.06 seconds including load and integrity checks.</p>
          </div>
          <div>{stages.map(([name, sub, body, detail]) => <details key={name}><summary>{name} / {sub}</summary><p>{body}</p><p>{detail}</p></details>)}</div>
        </div>
        <p>Media-free engineering exhibit. Documentary examples require separate redistribution clearance.</p>
      </section>
    </main>
  );
}

