# Fieldnote

Fieldnote pairs an on-device AI assistant and a device-protected credential
vault with computer-use workflows for most apps accessible through a browser or
desktop session. Reusable, editable templates help structure recurring tasks,
while each run stays under the user's approval.

## Privacy and routing

- Chat history, notes, reminders, saved facts, and route logs are stored in the
  app's local SQLite database.
- Notes, reminders, and Calendar tools are off until enabled in **Tools**.
  Calendar access is used only to read upcoming events; Fieldnote has no
  calendar-writing operation.
- Each assistant reply shows whether it ran locally or through the configured
  cloud endpoint, along with the reason for that route.
- A cloud request contains at most 12 chat messages, a memory summary capped at
  3,000 characters, and results from tools the user enabled. It does not upload
  the local database or unrelated device data.
- **Force local** prevents cloud requests, including an escalation after a local
  failure.
- On native platforms, the cloud API key is kept in SecureStore. The browser
  preview does not save API keys.

Cloud routing requires an OpenAI-compatible chat-completions endpoint and model
configured in **Settings**. Fieldnote does not claim to browse the web when the
configured endpoint has no live-information capability.

## On-device model

The default model is Gemma 4 E2B, quantized for XNNPACK. The approximately
2.5 GiB `.pte` weights are downloaded from the configurable URL in **Settings**
and checked against the required SHA-256 before use. The tokenizer vocabulary
is downloaded from the matching published Gemma profile and also checksum
verified. Its 22 KB tokenizer configuration is bundled at
`assets/model/gemma-tokenizer-config.json`.

The download can be paused and resumed. A failed checksum removes the bad file
and prevents the model from being marked ready.

Until the model is downloaded and loaded, Fieldnote labels the local response
runtime as a mock. Real inference uses `react-native-executorch` and requires a
native development build containing its native libraries. Expo Go and the
browser preview do not include that native runtime; they remain usable with the
mock local runtime and the optional cloud route.

## Development and checks

- Run the Fieldnote Expo workflow from the workspace preview.
- Typecheck: `pnpm --filter @workspace/fieldnote run typecheck`
- Inspect resolved native permissions with
  `pnpm --filter @workspace/fieldnote exec expo config --type public`.

Calendar permissions should remain read-only (`READ_CALENDAR` on Android).
The Expo Calendar config plugin is intentionally not enabled because its
default Android permission set also includes calendar writing.

Real ExecuTorch inference still needs to be confirmed in an iOS native
development build; the Replit browser preview cannot validate that runtime.

## Computer-use workflows

- Workflow drafting uses on-device Gemma for text and on-device LFM 2.5 VL for
  JPEG/PNG references. Drafts are not sent to the configured cloud endpoint.
  Approved Studio runs use a temporary E2B desktop and on-device vision by
  default; cloud inference is used only when the user chooses it or approves a
  handoff.
- Reference images for a local run pass through the Fieldnote API service for
  conversion before on-device analysis. Vault values stay out of model prompts,
  and no additional screenshots or references are sent to a model after vault
  entry.
- Computer use interacts with app screens in a browser or desktop session, so
  most apps reachable there do not need a custom app-specific integration.
  Mobile-only apps or services that block remote interaction may not work.
- Built-in workflow templates are editable starting points with step-level
  expected results and a completion check. Review each template for the target
  app before its first run; templates do not guarantee identical outcomes.
- Every workflow run requires user approval. Workflow schedules create review
  reminders only and never launch unattended runs.
- Vault credentials remain in device secure storage and are kept out of model
  prompts. The user approves each credential field before it is entered into
  the temporary desktop.