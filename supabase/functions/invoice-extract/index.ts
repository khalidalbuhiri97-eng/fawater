import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const responseSchema = {
  type: "OBJECT",
  properties: {
    documentType: { type: "STRING", enum: ["مبيعات", "مشتريات", "يحتاج تحديد النوع"] },
    classificationReason: { type: "STRING" },
    invoiceNumber: { type: "STRING", nullable: true },
    invoiceDate: { type: "STRING", nullable: true },
    day: { type: "STRING", nullable: true },
    paymentMethod: { type: "STRING", nullable: true },
    cashSales: { type: "NUMBER", nullable: true },
    networkSales: { type: "NUMBER", nullable: true },
    customFieldsExtracted: { type: "OBJECT", additionalProperties: { type: "STRING" } },
    issuerName: { type: "STRING", nullable: true },
    clientName: { type: "STRING", nullable: true },
    issuerTaxId: { type: "STRING", nullable: true },
    clientTaxId: { type: "STRING", nullable: true },
    currency: { type: "STRING", nullable: true },
    subtotal: { type: "NUMBER", nullable: true },
    taxAmount: { type: "NUMBER", nullable: true },
    taxRate: { type: "NUMBER", nullable: true },
    discount: { type: "NUMBER", nullable: true },
    pricesIncludeTax: { type: "BOOLEAN" },
    additionalFees: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, amount: { type: "NUMBER", nullable: true }, tax: { type: "NUMBER", nullable: true }, total: { type: "NUMBER", nullable: true } }, required: ["name"] } },
    grandTotal: { type: "NUMBER", nullable: true },
    notes: { type: "STRING" },
    overall_confidence: { type: "NUMBER" },
    field_confidence: { type: "OBJECT", additionalProperties: { type: "NUMBER" } },
    extraction_notes: { type: "ARRAY", items: { type: "STRING" } },
    unclear_fields: { type: "ARRAY", items: { type: "STRING" } },
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          code: { type: "STRING", nullable: true },
          sku: { type: "STRING", nullable: true },
          discountPercent: { type: "NUMBER", nullable: true },
          discountType: { type: "STRING", enum: ["amount", "percent"], nullable: true },
          quantity: { type: "NUMBER", nullable: true },
          unit: { type: "STRING", nullable: true },
          unitPrice: { type: "NUMBER", nullable: true },
          discount: { type: "NUMBER", nullable: true },
          tax: { type: "NUMBER", nullable: true },
          total: { type: "NUMBER", nullable: true },
          confidence: { type: "NUMBER" },
          unclear_fields: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["name", "confidence", "unclear_fields"],
      },
    },
  },
  required: ["documentType", "classificationReason", "overall_confidence", "extraction_notes", "unclear_fields", "items", "notes"],
};

function auditInvoice(data: any) {
  const notes: string[] = [...(Array.isArray(data.extraction_notes) ? data.extraction_notes : [])];
  const unclear = new Set<string>(Array.isArray(data.unclear_fields) ? data.unclear_fields : []);
  const pricesIncludeTax = data.pricesIncludeTax === true;
  let calculatedLineDiscounts = 0;

  for (let i = 0; i < (data.items || []).length; i++) {
    const item = data.items[i];
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice);
    const base = quantity * unitPrice;
    const discountType = String(item.discountType || (item.discountPercent != null ? "percent" : "amount"));
    const discountValue = Number(item.discountPercent ?? item.discount ?? 0);
    const lineDiscount = discountType === "percent" ? base * discountValue / 100 : discountValue;
    if (Number.isFinite(lineDiscount)) calculatedLineDiscounts += lineDiscount;

    if (item.quantity !== null && item.quantity !== undefined &&
        item.unitPrice !== null && item.unitPrice !== undefined &&
        item.total !== null && item.total !== undefined &&
        Number.isFinite(quantity) && Number.isFinite(unitPrice) && Number.isFinite(Number(item.total))) {
      const tax = Number(item.tax || 0);
      const expected = base - lineDiscount + (pricesIncludeTax ? 0 : tax);
      if (Math.abs(expected - Number(item.total)) > 0.05) {
        notes.push(`الصنف ${i + 1}: إجمالي الصنف لا يطابق الكمية والسعر والخصم والضريبة.`);
        unclear.add(`items[${i}].total`);
      }
    }
    if (discountType === "percent" && (discountValue < 0 || discountValue > 100)) {
      notes.push(`الصنف ${i + 1}: نسبة الخصم خارج النطاق الصحيح.`);
      unclear.add(`items[${i}].discountPercent`);
    }
    if (Number(item.confidence ?? 0) < 0.75) unclear.add(`items[${i}]`);
  }

  const fees = Array.isArray(data.additionalFees) ? data.additionalFees : [];
  const additionalFeesTotal = fees.reduce((sum: number, fee: any) => {
    const total = Number(fee.total);
    if (Number.isFinite(total)) return sum + total;
    const amount = Number(fee.amount || 0);
    const tax = pricesIncludeTax ? 0 : Number(fee.tax || 0);
    return sum + amount + tax;
  }, 0);

  const sub = Number(data.subtotal);
  const tax = Number(data.taxAmount || 0);
  const discount = Number(data.discount || 0);
  const total = Number(data.grandTotal);
  if (Number.isFinite(sub) && Number.isFinite(total)) {
    const expected = sub + (pricesIncludeTax ? 0 : tax) - discount + additionalFeesTotal;
    if (Math.abs(expected - total) > 0.05) {
      notes.push("الإجمالي النهائي لا يطابق المجموع والضريبة والخصم والرسوم الإضافية؛ يلزم التحقق من طريقة احتساب المستند.");
      unclear.add("grandTotal");
    }
  }

  const fieldConfidence = data.field_confidence && typeof data.field_confidence === "object" ? data.field_confidence : {};
  for (const [field, score] of Object.entries(fieldConfidence)) {
    if (Number(score) < 0.75) unclear.add(field);
  }
  const confidence = Number(data.overall_confidence ?? 0);
  const needsReview = confidence < 0.85 || unclear.size > 0 || notes.length > 0;
  return {
    ...data,
    additionalFeesTotal,
    lineDiscountTotal: calculatedLineDiscounts,
    audit_notes: notes,
    unclear_fields: [...unclear],
    needs_human_review: needsReview,
  };
}

async function geminiExtract(apiKey: string, model: string, mime: string, base64: string, corrective = "", customFields: any[] = [], vendorContext = "") {
  const customFieldNames = customFields
    .filter((field: any) => field?.aiExtract !== false)
    .map((field: any) => String(field?.name || field?.label || field?.id || "").trim())
    .filter(Boolean);
  const customInstruction = customFieldNames.length
    ? "استخرج الحقول الإضافية التالية إذا كانت ظاهرة بوضوح: " + customFieldNames.join("، ") + ". أعدها في customFieldsExtracted."
    : "customFieldsExtracted يجب أن تكون {}.";
  const prompt = `اقرأ الفاتورة بدقة ولا تخمّن الأرقام. إذا لم يكن الحقل مقروءاً أعد null وأضفه إلى unclear_fields. قيّم ثقتك من 0 إلى 1 لكل حقل داخل field_confidence ولكل صنف وفي overall_confidence. استخرج أسماء الأصناف ورموزها وSKU والكميات والوحدات وأسعار الوحدات وخصومات المبلغ أو النسبة والضرائب والإجماليات كما تظهر. حدّد pricesIncludeTax=true فقط إذا كانت الأسعار/الإجماليات شاملة الضريبة بوضوح، وإلا false عند ثبوت أنها غير شاملة، ولا تخمّن عند غياب الدليل. استخرج الرسوم الإضافية كعناصر مستقلة في additionalFees مع الاسم والمبلغ والضريبة والإجمالي. لا تكرر ضريبة أو خصماً محسوباً ضمن الإجمالي. استخرج day وpaymentMethod وcashSales وnetworkSales فقط إذا كانت ظاهرة صراحة. ${vendorContext} ${customInstruction} ${corrective}`;
  const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mime, data: base64 } }, { text: prompt }] }],
      generationConfig: { temperature: 0.1, responseMimeType: "application/json", responseSchema },
    }),
  });
  const body = await resp.json();
  if (!resp.ok) throw new Error(body?.error?.message || `Gemini HTTP ${resp.status}`);
  const text = body?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
  if (!text) throw new Error("Gemini returned an empty response");
  return JSON.parse(text);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const geminiKey = Deno.env.get("GEMINI_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey || !geminiKey) return json({ error: "Server secrets are not configured" }, 503);
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "Authentication required" }, 401);

  let fingerprint = "";
  let actorId = "";
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const input = await req.json();
    const bearer = authHeader.slice(7);
    if (bearer === serviceKey) {
      // Trusted server worker path. The service key is never sent to browsers.
      actorId = String(input.user_id || "");
    } else {
      const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
      const { data: authData, error: authError } = await userClient.auth.getUser();
      if (authError || !authData.user) return json({ error: "Invalid session" }, 401);
      actorId = authData.user.id;
    }
    if (!/^[0-9a-f-]{36}$/i.test(actorId)) return json({ error: "Invalid user identity" }, 400);
    const invoiceId = String(input.invoice_id || "");
    const organizationId = String(input.organization_id || "");
    const storagePath = String(input.storage_path || "");
    if (!/^[0-9a-f-]{36}$/i.test(invoiceId) || !/^[0-9a-f-]{36}$/i.test(organizationId) || !storagePath.startsWith(`${organizationId}/${invoiceId}/`)) {
      return json({ error: "Invalid invoice, organization or storage path" }, 400);
    }
    const { data: membership } = await admin.from("organization_members").select("id").eq("organization_id", organizationId).eq("user_id", actorId).eq("status", "active").maybeSingle();
    if (!membership) return json({ error: "You are not an active member of this organization" }, 403);
    const { data: invoice } = await admin.from("invoices").select("id,organization_id,custom_fields_values").eq("id", invoiceId).eq("organization_id", organizationId).maybeSingle();
    if (!invoice) return json({ error: "Invoice not found" }, 404);
    const { data: knownSuppliers } = await admin.from("suppliers")
      .select("name,tax_id,currency,notes")
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .limit(30);
    let vendorContext = Array.isArray(knownSuppliers) && knownSuppliers.length
      ? "مرجع الموردين السابق للمؤسسة (للمطابقة فقط، لا تنقل أي مبلغ أو تاريخ منه إلى الفاتورة الحالية): " +
        knownSuppliers.map((s: any) => [s.name, s.tax_id, s.currency, s.notes].filter(Boolean).join(" | ")).join(" ; ")
      : "";

    const { data: file, error: fileError } = await admin.storage.from("invoice-images").download(storagePath);
    if (fileError || !file) return json({ error: "Invoice image not found" }, 404);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    fingerprint = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const mime = file.type || input.mime_type || "image/jpeg";
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    const base64 = btoa(binary);
    const { data: reservation, error: reserveError } = await admin.rpc("reserve_user_ai_quota", {
      p_user_id: actorId, p_invoice_id: invoiceId, p_fingerprint: fingerprint,
    });
    if (reserveError) throw reserveError;
    if (!reservation?.allowed) {
      if (reservation?.duplicate) return json({ error: "تمت معالجة هذا الملف مسبقاً لهذا المستخدم.", duplicate: true, quota: reservation }, 409);
      return json({ error: "انتهى رصيد معالجة الفواتير لهذا الشهر.", code: "QUOTA_EXCEEDED", quota: reservation }, 402);
    }

    let model = "gemini-2.5-flash";
    const customFields = Array.isArray(input.custom_fields) ? input.custom_fields : [];
    let extracted = auditInvoice(await geminiExtract(geminiKey, model, mime, base64, "", customFields, vendorContext));
    // Add a small, organization-scoped supplier invoice history after the first extraction.
    // Historical amounts are context only and must never be copied into the current invoice.
    if (extracted.issuerTaxId || extracted.issuerName) {
      try {
        let historyQuery = admin.from("invoices")
          .select("invoice_date,invoice_number,subtotal,tax_amount,grand_total,currency,issuer_tax_id,issuer_name")
          .eq("organization_id", organizationId)
          .neq("id", invoiceId)
          .order("invoice_date", { ascending: false })
          .limit(5);
        historyQuery = extracted.issuerTaxId
          ? historyQuery.eq("issuer_tax_id", extracted.issuerTaxId)
          : historyQuery.eq("issuer_name", extracted.issuerName);
        const { data: priorVendorInvoices, error: historyError } = await historyQuery;
        if (!historyError && Array.isArray(priorVendorInvoices) && priorVendorInvoices.length) {
          vendorContext += " سجل فواتير سابقة للمورد نفسه (للمقارنة فقط، لا تستخدم مبالغها كقيم للفاتورة الحالية): " +
            priorVendorInvoices.map((row: any) =>
              [row.invoice_date, row.invoice_number, row.currency, row.subtotal, row.tax_amount, row.grand_total]
                .map((value) => value ?? "").join(" | ")
            ).join(" ; ");
        }
      } catch (historyError) {
        console.warn("Supplier invoice history lookup skipped:", historyError);
      }
    }

    if (extracted.needs_human_review) {
      model = "gemini-2.5-pro";
      try {
        extracted = auditInvoice(await geminiExtract(geminiKey, model, mime, base64,
          "أعد الفحص كخبير تدقيق. ركز على الأرقام والحقول التالية: " + extracted.unclear_fields.join(", ") + ". صحح أي عدم تطابق حسابي ولا تستنتج قيمة غير ظاهرة.", customFields, vendorContext));
      } catch (proError) {
        // Keep the valid Flash extraction for human review if Pro is unavailable or rate-limited.
        extracted.needs_human_review = true;
        extracted.audit_notes = [
          ...(extracted.audit_notes || []),
          "تعذر تشغيل نموذج التدقيق المتقدم Gemini Pro؛ تم الاحتفاظ بنتيجة Flash مع إلزام المراجعة البشرية.",
        ];
        model = "gemini-2.5-flash";
        console.warn("Gemini Pro escalation unavailable:", proError);
      }
    }

    const rawInvoiceDate = String(extracted.invoiceDate || "");
    const dateMatch = /^\d{4}-\d{2}-\d{2}$/.test(rawInvoiceDate);
    const parsedDate = dateMatch ? new Date(`${rawInvoiceDate}T00:00:00.000Z`) : null;
    const safeInvoiceDate = parsedDate && !Number.isNaN(parsedDate.getTime()) &&
      parsedDate.toISOString().slice(0, 10) === rawInvoiceDate ? rawInvoiceDate : null;
    if (rawInvoiceDate && !safeInvoiceDate) {
      extracted.unclear_fields = [...new Set([...(extracted.unclear_fields || []), "invoiceDate"])];
      extracted.audit_notes = [...(extracted.audit_notes || []), "تعذر التحقق من صيغة تاريخ الفاتورة؛ يرجى مراجعته يدوياً."];
      extracted.needs_human_review = true;
    }

    const { error: updateError } = await admin.from("invoices").update({
      document_type: extracted.documentType,
      invoice_number: extracted.invoiceNumber || "",
      invoice_date: safeInvoiceDate,
      day: extracted.day || "",
      cash_sales: extracted.cashSales,
      network_sales: extracted.networkSales,
      issuer_name: extracted.issuerName || "",
      client_name: extracted.clientName || "",
      issuer_tax_id: extracted.issuerTaxId || "",
      client_tax_id: extracted.clientTaxId || "",
      currency: extracted.currency || "",
      subtotal: extracted.subtotal,
      tax_amount: extracted.taxAmount,
      tax_rate: extracted.taxRate,
      discount: extracted.discount,
      prices_include_tax: extracted.pricesIncludeTax === true,
      additional_fees: extracted.additionalFees || [],
      additional_fees_total: extracted.additionalFeesTotal || 0,
      line_discount_total: extracted.lineDiscountTotal || 0,
      grand_total: extracted.grandTotal,
      notes: extracted.notes || "",
      custom_fields_values: {
        ...(invoice.custom_fields_values || {}),
        ...(extracted.customFieldsExtracted && typeof extracted.customFieldsExtracted === "object" ? extracted.customFieldsExtracted : {}),
        ...(extracted.paymentMethod ? { __official_payment_method: extracted.paymentMethod } : {}),
      },
      overall_confidence: extracted.overall_confidence,
      field_confidence: extracted.field_confidence || {},
      needs_human_review: extracted.needs_human_review,
      audit_notes: extracted.audit_notes,
      unclear_fields: extracted.unclear_fields,
      status: extracted.needs_human_review ? "تحتاج مراجعة" : "مكتملة",
      updated_at: new Date().toISOString(),
    }).eq("id", invoiceId).eq("organization_id", organizationId);
    if (updateError) throw updateError;

    const { error: itemsDeleteError } = await admin.from("invoice_items").delete().eq("invoice_id", invoiceId);
    if (itemsDeleteError) throw itemsDeleteError;
    if (extracted.items.length) {
      const rows = extracted.items.map((item: any) => ({
        invoice_id: invoiceId, name: item.name || "", code: item.code || item.sku || null,
        sku: item.sku || item.code || null,
        discount_percent: item.discountPercent ?? null,
        discount_type: item.discountType || (item.discountPercent != null ? "percent" : "amount"),
        quantity: item.quantity ?? null, unit: item.unit || null,
        unit_price: item.unitPrice ?? null, discount: item.discount ?? null,
        tax: item.tax ?? null, total: item.total ?? null,
      }));
      const { error: insertError } = await admin.from("invoice_items").insert(rows);
      if (insertError) throw insertError;
    }

    await admin.from("ai_extraction_logs").insert({
      invoice_id: invoiceId, provider: "gemini", model_name: model, status: "success",
      extracted_data: extracted, processing_time_ms: null,
    });
    const { data: completion, error: completeError } = await admin.rpc("complete_user_ai_quota", {
      p_user_id: actorId, p_fingerprint: fingerprint, p_model_name: model,
    });
    if (completeError) throw completeError;
    return json({ success: true, data: extracted, quota: completion, fingerprint });
  } catch (error) {
    if (fingerprint) await admin.rpc("refund_user_ai_quota", { p_user_id: actorId, p_fingerprint: fingerprint });
    console.error("invoice-extract:", error);
    return json({ error: error instanceof Error ? error.message : "Invoice extraction failed" }, 500);
  }
});
