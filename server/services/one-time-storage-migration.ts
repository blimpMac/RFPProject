import { adminClient } from "../lib/supabase.js";

const TRANSFER_TOKEN = "fdc96b523847479b833abb04429f512a45228a24aa39417ca492f56381218ca92011c22c068844d79b3e2f29b3fcc97e";
const TARGET_SIGNER = "https://nnvrmlokrhfjnvnvhysw.supabase.co/functions/v1/rfp-storage-migration-signer";
const OBJECTS = [{"name":"005fe889-cf65-46c6-aedb-017e70a6bb48/1-UAT-type-4-1795570264629.png","mime_type":"image/png","size_bytes":1219466},{"name":"08bfa6db-0607-476d-83ec-6c3bd425b2e8/1-LIVE-UAT-reject.png","mime_type":"image/png","size_bytes":68},{"name":"14e7a3cb-0366-4416-8532-3d34fe6e3d66/1-LIVE-UAT-return.png","mime_type":"image/png","size_bytes":68},{"name":"1c4da13c-f74d-462a-9f4c-310342c22969/1-UAT-type-2-1795570221695.png","mime_type":"image/png","size_bytes":1219466},{"name":"20bcc29a-ae5d-4f9f-b248-e02f64a32f17/1-PRODUCTION-FORM-CHECK-9.png","mime_type":"image/png","size_bytes":1219466},{"name":"27970556-62c0-420a-8817-79ea9f92a45f/1-PRODUCTION-FORM-CHECK-6.png","mime_type":"image/png","size_bytes":1219466},{"name":"2bebda40-0e66-4173-a433-5c451b56459f/1-SAMPLE_---_2026_EXECUTIVE_RF_FORM.pdf","mime_type":"application/pdf","size_bytes":77196},{"name":"368df864-ec7d-421e-b061-9b68563832e6/1-rf-upload-uat.png","mime_type":"image/png","size_bytes":68},{"name":"3b88fceb-dfd8-4a76-88f5-496ca0f31a9b/1-PRODUCTION-FORM-CHECK-1.png","mime_type":"image/png","size_bytes":1219466},{"name":"3b951866-0a9b-4ec0-979b-9bf66304a142/1-UAT-type-10-1795570853831.png","mime_type":"image/png","size_bytes":1219466},{"name":"48b4b9c3-e42d-49be-b4af-c3f486929fbe/1-PRODUCTION-FORM-CHECK-8.png","mime_type":"image/png","size_bytes":1219466},{"name":"4ad6f9b3-a533-4d39-ba47-5761f2840645/1-PRODUCTION-FORM-CHECK-4.png","mime_type":"image/png","size_bytes":1219466},{"name":"54967d48-9426-4f3b-9968-3932e2cddf1f/1-UAT-return-approve-1794454095163.png","mime_type":"image/png","size_bytes":1219466},{"name":"582cbc9c-4244-4e6c-8097-8f1fa11e367b/1-UAT-printout-demo-1794467685940.png","mime_type":"image/png","size_bytes":1219466},{"name":"5aee7c99-7c34-4dc2-80ad-7d8ea2e4e228/1-UAT-type-1-1795570196121.png","mime_type":"image/png","size_bytes":1219466},{"name":"68c5c32b-bfbf-415e-9d61-277772a7cc47/1-UAT-type-8-1795570335014.png","mime_type":"image/png","size_bytes":1219466},{"name":"69eb0503-bf12-486c-bf76-daf5c74e6c57/1-UAT-type-11-1795570880890.png","mime_type":"image/png","size_bytes":1219466},{"name":"73da8600-f041-4e85-af23-311edc24f503/1-UAT-email-layout-1794461403489.png","mime_type":"image/png","size_bytes":1219466},{"name":"7c2389ba-fd74-4c60-bf79-d996592eca62/1-PRODUCTION-FORM-CHECK-10.png","mime_type":"image/png","size_bytes":1219466},{"name":"7d16a3d2-1612-4c85-9b0a-0a541c3a8611/1-PRODUCTION-FORM-CHECK-3.png","mime_type":"image/png","size_bytes":1219466},{"name":"903ff596-04ba-4470-9089-d2096a0663c9/1-UAT-type-5-1795570284544.png","mime_type":"image/png","size_bytes":1219466},{"name":"91527dd1-e21d-4df1-81ba-9bf4ee9aa159/1-AFS_2025__GPI_.pdf","mime_type":"application/pdf","size_bytes":7200784},{"name":"9c49ab0c-fafb-43da-a6cd-59d3bb23758e/1-UAT-RF-Liquidation-1794468226693.png","mime_type":"image/png","size_bytes":1219466},{"name":"9f69f926-fb81-4963-85fb-2696c68491de/1-PRODUCTION-FORM-CHECK-5.png","mime_type":"image/png","size_bytes":1219466},{"name":"9fbc1373-ac76-4ebd-9631-5e3c810820e7/1-UAT-type-9-1795570352114.png","mime_type":"image/png","size_bytes":1219466},{"name":"a0628e29-0715-4e35-a573-1bfb85aa1d96/1-UAT-type-7-1795570319180.png","mime_type":"image/png","size_bytes":1219466},{"name":"a2a2c918-0658-4342-92a7-f994e345738f/1-UAT-type-3-1795570242870.png","mime_type":"image/png","size_bytes":1219466},{"name":"c37c40e0-4039-4d76-b1de-543443bc23c5/1-TEMPORARY-RFP-APPROVAL-ATTACHMENT.pdf","mime_type":"application/pdf","size_bytes":801},{"name":"cc543fd9-eba9-4e34-9338-8a96bea01b30/1-UAT-type-6-1795570301852.png","mime_type":"image/png","size_bytes":1219466},{"name":"cc7bfb40-c6ef-4c65-a62f-31af49452cdb/1-LIVE-UAT-supporting-document.png","mime_type":"image/png","size_bytes":68},{"name":"ddb98dc0-236e-466a-a9df-5ac0a542d327/1-UAT-return-v2-1794460049836.png","mime_type":"image/png","size_bytes":1219466},{"name":"dfd05317-c0ec-4d21-870f-21fe427ed820/1-PRODUCTION-FORM-CHECK-2.png","mime_type":"image/png","size_bytes":1219466},{"name":"eb231767-8040-459e-bb97-0c36cadcb37e/1-PRODUCTION-FORM-CHECK-7.png","mime_type":"image/png","size_bytes":1219466},{"name":"f5dccf20-4438-4090-aabe-1ef355960a1d/1-UAT-reject-1794454014009.png","mime_type":"image/png","size_bytes":1219466},{"name":"f758f2d6-ec98-4923-9860-50fcc20b76af/1-UAT-reject-v2-1794459977501.png","mime_type":"image/png","size_bytes":1219466}];

export async function handleOneTimeStorageMigration(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return Response.json({ ok: false, error: "Method not allowed" }, { status: 405 });
  }

  const url = new URL(request.url);
  if (url.searchParams.get("key") !== TRANSFER_TOKEN) {
    return new Response("Not found", { status: 404 });
  }

  const index = Number(url.searchParams.get("index"));
  if (!Number.isInteger(index) || index < 0 || index >= OBJECTS.length) {
    return Response.json({ ok: false, error: "Invalid file index", total: OBJECTS.length }, { status: 400 });
  }

  const item = OBJECTS[index];
  const db = adminClient();

  try {
    const { data: file, error: downloadError } = await db.storage
      .from("rfp-attachments")
      .download(item.name);
    if (downloadError || !file) {
      throw new Error(downloadError?.message || "Source download failed");
    }

    const signerResponse = await fetch(TARGET_SIGNER, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-transfer-token": TRANSFER_TOKEN,
      },
      body: JSON.stringify({ path: item.name }),
    });
    const signer = await signerResponse.json().catch(() => ({})) as { signedUrl?: string; error?: string };
    if (!signerResponse.ok || !signer.signedUrl) {
      throw new Error(signer.error || "Target upload authorization failed");
    }

    const uploadResponse = await fetch(signer.signedUrl, {
      method: "PUT",
      headers: {
        "content-type": item.mime_type || file.type || "application/octet-stream",
        "cache-control": "3600",
      },
      body: file,
    });
    if (!uploadResponse.ok) {
      const detail = await uploadResponse.text().catch(() => "");
      throw new Error("Target upload failed: " + uploadResponse.status + " " + detail.slice(0, 160));
    }

    return Response.json({
      ok: true,
      index,
      total: OBJECTS.length,
      sizeBytes: item.size_bytes,
    });
  } catch (error) {
    return Response.json({
      ok: false,
      index,
      error: error instanceof Error ? error.message : "Unknown transfer error",
    }, { status: 502 });
  }
}
