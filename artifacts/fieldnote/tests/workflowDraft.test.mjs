import assert from "node:assert/strict";
import { test } from "node:test";
import jpeg from "jpeg-js";
import UPNG from "upng-js";
import { buildWorkflowDraftPrompt, parseWorkflowDraft } from "../src/workflowAI.ts";
import { normalizeWorkflowReferenceImage } from "../src/workflowImageCodec.ts";

const validDraft = {
  title: "Review the schedule",
  goal: "Check the next week's schedule.",
  platform: "browser",
  successCriteria: "The schedule is visible.",
  steps: [
    { title: "Open schedule", instruction: "Open the schedule page.", expectedResult: "The schedule is shown." },
    { title: "Verify dates", instruction: "Check the displayed date range.", expectedResult: "The requested week is visible." },
  ],
};

test("builds a local-only workflow prompt from workflow-specific context", () => {
  const prompt = buildWorkflowDraftPrompt({
    prompt: "Create a weekly schedule review.",
    conversation: [{ role: "user", content: "Use the scheduling page." }],
    images: [{ mimeType: "image/png", base64: "aGVsbG8=" }],
  });

  assert.match(prompt, /workflow-specific conversation/i);
  assert.match(prompt, /Use the scheduling page/);
  assert.match(prompt, /1 reference image/);
  assert.match(prompt, /Create a weekly schedule review/);
  assert.doesNotMatch(prompt, /main chat|saved memories/i);
  assert.throws(
    () => buildWorkflowDraftPrompt({ prompt: "  ", conversation: [], images: [] }),
    /Describe the workflow/,
  );
});

test("validates and converts on-device model output into editable workflow steps", () => {
  const draft = parseWorkflowDraft(`\`\`\`json\n${JSON.stringify(validDraft)}\n\`\`\``);
  assert.equal(draft.platform, "browser");
  assert.equal(draft.steps.length, 2);
  assert.ok(draft.steps.every((step) => step.id && step.title && step.instruction && step.expectedResult));
  assert.throws(
    () => parseWorkflowDraft("not json"),
    /on-device model did not return a valid workflow JSON draft/,
  );
  assert.throws(
    () => parseWorkflowDraft(JSON.stringify({ ...validDraft, steps: [validDraft.steps[0]] })),
    /between 2 and 16 steps/,
  );
});

test("normalizes PNG references to a letterboxed local RGB frame", () => {
  const rgba = new Uint8Array([
    255, 0, 0, 255,
    0, 0, 255, 255,
  ]);
  const png = UPNG.encode([rgba.buffer], 2, 1, 0, undefined, true);
  const frame = normalizeWorkflowReferenceImage({
    mimeType: "image/png",
    base64: Buffer.from(png).toString("base64"),
  });

  assert.equal(frame.width, 512);
  assert.equal(frame.height, 512);
  assert.equal(frame.format, "rgb");
  assert.equal(frame.rgbData.byteLength, 512 * 512 * 3);
  assert.deepEqual([...frame.rgbData.slice(0, 3)], [255, 255, 255]);
  const leftPixel = (200 * 512 + 100) * 3;
  const rightPixel = (200 * 512 + 400) * 3;
  assert.ok(frame.rgbData[leftPixel] > frame.rgbData[leftPixel + 2]);
  assert.ok(frame.rgbData[rightPixel + 2] > frame.rgbData[rightPixel]);
});

test("normalizes JPEG references and rejects formats unsupported by local drafting", () => {
  const rgba = new Uint8Array([
    40, 120, 220, 255,
    40, 120, 220, 255,
  ]);
  const jpegBytes = jpeg.encode({ data: rgba, width: 2, height: 1 }, 90).data;
  const frame = normalizeWorkflowReferenceImage({
    mimeType: "image/jpeg",
    base64: Buffer.from(jpegBytes).toString("base64"),
  });
  assert.equal(frame.rgbData.byteLength, 512 * 512 * 3);

  assert.throws(
    () => normalizeWorkflowReferenceImage({ mimeType: "image/webp", base64: "aGVsbG8=" }),
    /support JPEG and PNG/,
  );
  assert.throws(
    () => normalizeWorkflowReferenceImage({ mimeType: "image/png", base64: "not base64" }),
    /not valid base64/,
  );
});
