import { radium } from "./radium.js";
import { evidence } from "./evidence.js";
import { shots } from "./isdal.js";
import { tylenol } from "./tylenol-v3.js";

type Box = { x: number; y: number; width: number; height: number };
type Passage = {
  start: number;
  end: number;
  motion: string;
  treatment: string;
  selected: number;
  candidates: {
    id: number;
    width: number;
    height: number;
    zoom: number;
    score: number;
  }[];
};
type Note = readonly [
  label: string,
  quote: string,
  headline: string,
  commentary: string,
];
export interface CaseStudy {
  title: string;
  base: string;
  backdrop: number;
  dimBackdrop?: boolean;
  preview: number;
  fps: number;
  recording: string;
  productionNote?: string;
  unit: "dB" | "gain";
  florence: string;
  history: string;
  caution?: { source: number; text: string };
  notes: readonly Note[];
  shots: Passage[];
  photos: {
    caption: string;
    objects: { label: string; region: Box }[];
    ocr: string[];
    regions: { kind: string; region: Box; scores: (number | null)[] }[];
  }[];
  edits: {
    reason: string;
    layers: { id: number; role: string; frame: number }[];
  }[];
  words: { text: string; start: number; end: number }[];
  envelope: { time: number; value: number }[];
}

export const cases: readonly CaseStudy[] = [
  {
    ...evidence,
    shots,
    title: "The Isdal Woman",
    base: "./isdal-v2/",
    backdrop: 12,
    preview: 25,
    fps: 30,
    recording: "Intervention",
    unit: "dB",
    envelope: evidence.envelope.map(({ time, db }) => ({ time, value: db })),
    florence: "Production observation",
    history:
      "None of the twelve sources had a documented capture range. The spoken date comes from the supplied script.",
    caution: {
      source: 12,
      text: "The detector mislabels this group as “animal”.",
    },
    notes: [
      [
        "Opening",
        "The Isdal Woman.",
        "Rocky wooded valley",
        "Florence described sparse trees and a forest floor. The hero push continues through the discovery.",
      ],
      [
        "Search",
        "On November 29, 1970, hikers found her body near Bergen…",
        "Search on a forest slope",
        "The model suggested people in brush. The edit retains the forest framing across the cut and uses the spoken date to separate views.",
      ],
      [
        "Evidence",
        "Police later found two suitcases at the railway station…",
        "Clothing and belongings",
        "The model suggested a head and plaid fabric. The edit pairs archival images. No verified suitcase photograph was available.",
      ],
      [
        "Aliases",
        "She had moved through Norway under multiple false names.",
        "Handwritten registration form",
        "Florence suggested a grid of writing. OCR recovered no readable lines. The document treatment preserves the layout.",
      ],
      [
        "Closing",
        "More than fifty years later, no one has proved who she was…",
        "Illustrated portrait",
        "Florence described a drawing. The slow pull ends on an illustration, with identity still unresolved.",
      ],
    ],
  },
  {
    ...tylenol,
    unit: "dB",
    dimBackdrop: true,
    caution: {source: 5, text: "The headline reports five deaths. The later count is seven. OCR also misreads part of the headline."},
    notes: [
      [
        "Opening",
        "In 1982, people around Chicago began dying…",
        "From headline to portraits",
        "The clipping rises as the title clears. The grid enters at frame 78 on the words “began dying” and stays through the warning.",
      ],
      [
        "Stores",
        "The bottles had been purchased from normal stores…",
        "An ordinary purchase",
        "A cut to the shopper shifts the story to everyday life. The frame opens out to show the shelves.",
      ],
      [
        "Discovery",
        "Investigators soon discovered…",
        "Back on the shelves",
        "The headline returns. At frame 598 the shopper reappears alongside it as the narration returns to the shelves.",
      ],
      [
        "Recall",
        "Panic spread across the country as millions of bottles were recalled.",
        "The recall",
        "The case summary replaces the pair. The caption highlights “millions of bottles” while the page stays in view.",
      ],
      [
        "Seals",
        "The case changed the way medicine is packaged forever…",
        "Time to read the diagram",
        "The diagram stays in place for 259 frames. Compare its packaging labels with the partial OCR.",
      ],
      [
        "Closing",
        "…the person responsible was never caught.",
        "An unresolved ending",
        "The case summary returns for the final question of responsibility. The still frame avoids singling out a suspect.",
      ],
    ],
  },
  {
    ...radium,
    productionNote: "Studio ranked five tracks against the narration. Scott Buckley’s Undertow ranked first at 67.35 points. The uninterrupted excerpt starts 38 seconds into the recording. The score weighs changes in energy and possible interference with speech. Rendering took 86.4 seconds of the 129.8-second production run.",
    unit: "dB",
    preview: 20.85,
    dimBackdrop: true,
    history: "The 11 supplied images have no documented capture dates. Florence excerpts and OCR come from production. Four word timings were interpolated between acoustic anchors.",
    caution: { source: 4, text: "Florence suggests food. Compare the workbench with the wider workshop view before accepting that reading." },
    notes: [
      ["Workshop", "In the 1920s, young women were hired…", "From room to workbench", "The workshop establishes scale. A closer view enters at 3.60 seconds as the narration reaches the dials."],
      ["Brush", "…put the bristles between their lips…", "A gesture and its consequence", "One continuous approach lasts 12.17 seconds. The hand stays in view as the narration moves from the instruction to repeated exposure."],
      ["Pause", "At first, everything seemed normal.", "A pause before the reversal", "The photograph pulls back. From 20.43 to 21.66 seconds, “seemed normal.” takes the place of the ordinary caption. The subtitle track retains the phrase."],
      ["Revelation", "Then their teeth began falling out.", "A comparison in one frame", "A cut replaces the group with two views in a single source. The camera moves across the spoken change without identifying anyone by appearance."],
      ["Pain", "Some developed holes in their bones…", "The wider scene", "The frame opens out to include the surrounding people. The image alone cannot establish a diagnosis."],
      ["Claims", "The companies insisted the work was safe…", "Time for one photograph", "A second view would have had only 38 frames. The editor stays with the meeting photograph. It cannot verify what anyone said."],
      ["Closing", "…many of the women were already dying.", "A still closing image", "The clipping holds for nearly six seconds. Its small print defeats parts of the OCR. The last words remain in the ordinary Baskerville style."],
    ],
  },
];

