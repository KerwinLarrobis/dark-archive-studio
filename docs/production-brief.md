# Production brief

Studio accepts a strict JSON package, version 1.0 or 1.1, from any authoring workflow. Paste a complete object or a fenced JSON block into New film. The [JSON schema](studio/production-brief.schema.json) defines field types; semantic validation also checks unique IDs, entity references, chronology, callbacks and exact spoken emphasis.

Only ordered beat narration is spoken. Specify observable visual subjects in spoken order, mark source uncertainties and distinguish capture dates from event dates. Supply actual media separately and annotate provenance. A callback must point to an earlier beat. The optional publishing metadata is separate from speech. Composition defaults to automatic; use explicit direction only where justified.

The following fictional example is a format demonstration. It has no associated source photography or historical claims.

```json
{
  "version": "1.1",
  "publishing": {
    "title": "A searchable place or name and one verified detail",
    "description": "A concise, accurate introduction for a YouTube viewer.",
    "hashtags": [
      "#Subject",
      "#Place",
      "#History"
    ]
  },
  "story": {
    "title": "The Station Inquiry",
    "hook": "One entry was missing",
    "background": "Explain the documented event, location, period, participants and stakes.",
    "entities": [
      {
        "id": "topic",
        "kind": "event",
        "name": "Station inquiry of 1932",
        "context": "The specific event under investigation."
      },
      {
        "id": "alias-1",
        "kind": "event",
        "name": "Platform inquiry",
        "context": "An alternative name for the same inquiry in the archives."
      },
      {
        "id": "station",
        "kind": "place",
        "name": "Station name",
        "context": "The relevant platform and its location."
      },
      {
        "id": "register",
        "kind": "object",
        "name": "Station register",
        "context": "The handwritten book used to record arrivals."
      }
    ],
    "sources": [
      {
        "url": "https://example.org/inquiry",
        "title": "Original inquiry record",
        "supports": "Identify the particular claim and page supported by this record."
      },
      {
        "url": "https://example.org/photograph",
        "title": "Archive item and catalogue number",
        "supports": "Identify the actual view and date shown and explain its relevance."
      }
    ],
    "uncertainties": [
      "State what the record cannot establish."
    ]
  },
  "direction": {
    "atmosphere": "Restrained archival investigation",
    "emotionalArc": "Ordinary routine gives way to uncertainty at the discovery.",
    "music": "Serious investigative suspense with restrained melodic development",
    "ambience": "Keep the voice clear above a continuous understated bed.",
    "soundEffects": "off"
  },
  "beats": [
    {
      "id": "arrival",
      "narration": "The station register listed every train except one.",
      "purpose": "hook",
      "emotion": "Unease",
      "pacing": "measured",
      "visualSubjects": [
        {
          "description": "Archival exterior showing the station platform and tracks",
          "entityRefs": [
            "station"
          ],
          "period": {
            "from": 1930,
            "to": 1935
          }
        },
        {
          "description": "Open station register with ruled columns",
          "entityRefs": [
            "register"
          ]
        }
      ],
      "emphasis": [
        "except one"
      ],
      "composition": "auto",
      "audioIntent": "Introduce low investigative tension immediately."
    },
    {
      "id": "finding",
      "callbackTo": "arrival",
      "narration": "The inquiry never established why that train was missing.",
      "purpose": "unresolved",
      "emotion": "Uncertainty",
      "pacing": "hold",
      "visualSubjects": [
        {
          "description": "The same register open at the page discussed in the inquiry",
          "entityRefs": [
            "register"
          ]
        }
      ],
      "composition": "preserve",
      "audioIntent": "Keep quiet musical support through the last phrase."
    }
  ]
}
```
