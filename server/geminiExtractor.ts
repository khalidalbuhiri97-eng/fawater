import { GoogleGenAI } from '@google/genai';
import { createHash } from 'node:crypto';
import { getSupabaseAdmin } from './supabaseAdmin.js';

// Use Gemini 3.5 Flash-Lite by default; allow an explicit valid server-side override.
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const VALID_GEMINI_MODEL_REGEX = /^gemini-[a-z0-9][a-z0-9._-]*$/i;
let warnedInvalidModel = false;

export function resolveGeminiModel(rawModel = process.env.GEMINI_MODEL): string {
  const cleaned = (rawModel || '')
    .trim()
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .replace(/^(?:models\/)+/i, '')
    .trim();
  if (!cleaned || !VALID_GEMINI_MODEL_REGEX.test(cleaned)) {
    if (cleaned && !warnedInvalidModel) {
      warnedInvalidModel = true;
      console.warn(
        `[geminiExtractor] Ignoring invalid GEMINI_MODEL override; falling back to ${DEFAULT_GEMINI_MODEL}.`
      );
    }
    return DEFAULT_GEMINI_MODEL;
  }
  return cleaned;
}

export const GEMINI_MODEL = resolveGeminiModel();
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isRetryableGeminiError(error: any): boolean {
  const status = error?.status || error?.statusCode || error?.code;
  const msg = String(error?.message || '').toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('rate limit') ||
    msg.includes('resource exhausted') ||
    msg.includes('unavailable') ||
    msg.includes('timeout')
  );
}

export function toOptionalNumber(val: any): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[,،\s]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function normalizeDocumentType(raw: any): 'مبيعات' | 'مشتريات' | 'يحتاج تحديد النوع' {
  const text = String(raw || '').trim();
  if (text === 'مبيعات' || text.toLowerCase() === 'sales') return 'مبيعات';
  if (text === 'مشتريات' || text.toLowerCase() === 'purchases') return 'مشتريات';
  return 'يحتاج تحديد النوع';
}

export function normalizeMimeType(mimeType?: string, fileName?: string): string {
  const m = String(mimeType || '').trim().toLowerCase();
  if (m === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_MIME_TYPES.has(m)) return m;
  const ext = String(fileName || '').split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return m || 'image/jpeg';
}

export function stripDataUrlPrefix(base64: string): string {
  const idx = base64.indexOf(',');
  if (base64.startsWith('data:') && idx !== -1) {
    return base64.slice(idx + 1).trim();
  }
  return base64.trim();
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string, onTimeout?: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function logAiExtraction(params: {
  invoiceId?: string;
  modelName?: string;
  status: 'success' | 'failed';
  errorMessage?: string;
  extractedData?: any;
  processingTimeMs: number;
}) {
  if (!params.invoiceId || !UUID_REGEX.test(params.invoiceId)) return;
  const client = getSupabaseAdmin();
  if (!client) return;
  try {
    await client.from('ai_extraction_logs').insert({
      invoice_id: params.invoiceId,
      provider: 'gemini',
      model_name: params.modelName || resolveGeminiModel(),
      status: params.status,
      error_message: params.errorMessage || null,
      extracted_data: params.extractedData || null,
      processing_time_ms: params.processingTimeMs,
    });
  } catch {
    // Non-fatal logging failure
  }
}

export interface ExtractInvoiceInput {
  invoiceId?: string;
  imageBase64: string;
  mimeType?: string;
  fileName?: string;
  customFields?: any[];
  organizationName?: string;
  activityType?: string;
  manualDocumentType?: string;
  selectedPosition?: 'top' | 'bottom' | null;
}

export interface ExtractedInvoiceData {
  documentType: 'مبيعات' | 'مشتريات' | 'يحتاج تحديد النوع';
  classificationReason: string;
  invoiceNumber: string;
  invoiceDate: string;
  day: string;
  issuerName: string;
  paymentMethod: string;
  clientName: string;
  issuerTaxId: string;
  clientTaxId: string;
  currency: string;
  subtotal: number | null;
  taxAmount: number | null;
  taxRate: number | null;
  discount: number | null;
  pricesIncludeTax?: boolean;
  additionalFees?: Array<{ name: string; amount?: number | null; tax?: number | null; total?: number | null }>;
  additionalFeesTotal?: number;
  lineDiscountTotal?: number;
  grandTotal: number | null;
  cashSales: number | null;
  networkSales: number | null;
  notes: string;
  items: any[];
  customFieldsExtracted: Record<string, any>;
  multi_invoice_check?: { detected_count: number; requires_user_selection: boolean; selected_position: 'top' | 'bottom' | null; candidates: Array<{ position: 'top' | 'bottom'; issuerName: string; invoiceNumber: string; grandTotal: number | null; confidence: number }> };
  image_sha256?: string;
  invoice_data_fingerprint?: string;
  fingerprint?: string;
  needsHumanReview?: boolean;
  auditNotes?: string[];
  unclearFields?: string[];
  math_audit?: { issues: string[] };
}

export class ExtractionValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function extractInvoiceWithGemini(
  input: ExtractInvoiceInput,
  abortSignal?: AbortSignal
): Promise<ExtractedInvoiceData> {
  const startedAt = Date.now();
  const {
    imageBase64,
    mimeType,
    fileName,
    customFields,
    organizationName,
    activityType,
    invoiceId,
    manualDocumentType,
    selectedPosition,
  } = input;

  const normalizedManualType = normalizeDocumentType(manualDocumentType);
  const hasManualClassification =
    normalizedManualType === 'مبيعات' || normalizedManualType === 'مشتريات';
  const activeModel = resolveGeminiModel();

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!imageBase64 || typeof imageBase64 !== 'string') {
      throw new ExtractionValidationError('صورة الفاتورة مطلوبة (imageBase64 missing)', 400);
    }

    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new ExtractionValidationError(
        'مفتاح Gemini API غير مهيأ (GEMINI_API_KEY). أضفه إلى متغيرات البيئة السرية في Vercel أو الخادم ثم أعد النشر.',
        500
      );
    }

    const cleanBase64 = stripDataUrlPrefix(imageBase64);
    const safeMimeType = normalizeMimeType(mimeType, fileName);

    if (!ALLOWED_MIME_TYPES.has(safeMimeType)) {
      throw new ExtractionValidationError(
        `نوع الملف غير مدعوم (${safeMimeType}). المسموح: JPG, PNG, WEBP, PDF.`,
        400
      );
    }

    const decodedSize = Buffer.byteLength(cleanBase64, 'base64');
    if (decodedSize < 32) {
      throw new ExtractionValidationError('محتوى الصورة المرسل غير صالح أو فارغ.', 400);
    }
    if (decodedSize > MAX_IMAGE_BYTES) {
      throw new ExtractionValidationError('حجم الملف يتجاوز الحد الأقصى المسموح (15 ميجابايت).', 413);
    }

    console.info(
      `[geminiExtractor] Processing (${safeMimeType}, ${(decodedSize / 1024).toFixed(1)} KB, type=${
        hasManualClassification ? normalizedManualType : 'auto'
      }) for "${organizationName || 'N/A'}"`
    );

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    // Keep the per-invoice prompt compact to reduce input-token usage on the free quota.
    const customFieldNames = (customFields || [])
      .filter((field: any) => field?.aiExtract !== false)
      .map((field: any) => `${field.name || field.label || field.id}:${field.type || 'نص'}`)
      .filter((field: string) => !field.startsWith('undefined:'))
      .join('، ');

    const typeInstruction = hasManualClassification
      ? `النوع محدد يدوياً: ${normalizedManualType}؛ لا تغيّره.`
      : 'صنّف إلى مبيعات (بيع صادر/تقرير نقطة بيع)، أو مشتريات (شراء وارد)، أو يحتاج تحديد النوع عند الشك.';

    const prompt = `استخرج بيانات المستند المرفق كـ JSON فقط، دون شرح.
السياق: ${organizationName || 'مؤسسة'}؛ النشاط: ${activityType || 'تجاري'}.
${typeInstruction}
فحص تعدد الفواتير إلزامي قبل الاستخراج: افحص كامل الصورة بحثاً عن فاتورتين منفصلتين أو إيصالين مستقلين في موضعين رأسيين (علوي وسفلي). لا تعتبر تكرار النص داخل فاتورة واحدة فاتورة ثانية.
أعد أولاً multi_invoice_check بالشكل {detected_count:number, requires_user_selection:boolean, selected_position:"top"|"bottom"|null, candidates:[{position:"top"|"bottom",issuerName,invoiceNumber,grandTotal,confidence}]}.
إذا اكتشفت فاتورتين ولم يرسل selectedPosition، لا تدمج بياناتهما ولا تستخرج فاتورة افتراضية؛ أعد المرشحين فقط مع requires_user_selection=true.
${selectedPosition ? `اختيار المستخدم: ${selectedPosition === 'top' ? 'الفاتورة العليا (top)' : 'الفاتورة السفلية (bottom)'}. استخرج هذه الفاتورة وحدها وتجاهل الأخرى.` : 'لم يحدد المستخدم فاتورة بعد؛ لا تدمج بيانات فاتورتين.'}
لا تستخدم أي رقم أو تاريخ أو مبلغ من الجزء الآخر.
المفاتيح عند وجود اختيار أو فاتورة واحدة:
documentType, classificationReason, invoiceNumber, invoiceDate(YYYY-MM-DD), day(عربي),
issuerName, paymentMethod, clientName, issuerTaxId, clientTaxId, currency,
subtotal, taxAmount, taxRate, discount, pricesIncludeTax, additionalFees[{name,amount,tax,total}], grandTotal, cashSales, networkSales,
notes, items[{name,code,sku,quantity,unit,unitPrice,discount,discountPercent,discountType,tax,total}],
customFieldsExtracted.
الحقول غير المقروءة أو غير الموجودة = null، وitems = [] عند عدم وجود أصناف.
لا تخمّن أي قيمة أو تاريخ؛ لا تفترض نسبة ضريبة. استخرج cashSales وnetworkSales فقط إذا ظهرتا منفصلتين صراحة.
نوع المستند وأطرافه: المبيعات صادرة من المؤسسة، والمشتريات واردة إليها.
${customFieldNames ? `الحقول الإضافية المطلوبة: ${customFieldNames}. أعد قيمها داخل customFieldsExtracted باستخدام الاسم كمفتاح.` : 'customFieldsExtracted: {}'}
أعد JSON صالحاً فقط وبالمفاتيح المحددة.`;

    let response: any;
    let lastError: any;
    // One invoice is processed per Vercel invocation. Two bounded attempts keep
    // execution below the serverless time limit and avoid orphaned Gemini calls.
    for (let attempt = 0; attempt < 2; attempt++) {
      const requestController = new AbortController();
      const forwardAbort = () => requestController.abort(abortSignal?.reason);
      if (abortSignal?.aborted) forwardAbort();
      else abortSignal?.addEventListener('abort', forwardAbort, { once: true });
      try {
        response = await withTimeout(
          ai.models.generateContent({
            model: activeModel,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: safeMimeType,
                    data: cleanBase64,
                  },
                },
                {
                  text: prompt,
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              abortSignal: requestController.signal,
            },
          }),
          20000,
          'انتهت مهلة الاتصال بخدمة Gemini (20 ثانية). يرجى إعادة المحاولة.',
          () => requestController.abort()
        );
        break;
      } catch (err: any) {
        requestController.abort();
        lastError = err;
        if (attempt < 1 && isRetryableGeminiError(err)) {
          await sleep(1000);
          continue;
        }
        throw err;
      } finally {
        abortSignal?.removeEventListener('abort', forwardAbort);
      }
    }

    if (!response) {
      throw lastError || new Error('لم ترد استجابة من خدمة Gemini');
    }

    const textOutput = response.text || '';
    if (!textOutput.trim()) {
      throw new Error('أعاد Gemini استجابة فارغة؛ يرجى التأكد من وضوح الصورة والمحاولة مجدداً.');
    }

    let jsonStr = textOutput.trim();
    if (jsonStr.startsWith('```json')) {
      jsonStr = jsonStr.replace(/^```json\s*/, '').replace(/\s*```$/, '');
    } else if (jsonStr.startsWith('```')) {
      jsonStr = jsonStr.replace(/^```\s*/, '').replace(/\s*```$/, '');
    }

    let parsedData: any;
    try {
      parsedData = JSON.parse(jsonStr);
    } catch {
      const firstBrace = jsonStr.indexOf('{');
      const lastBrace = jsonStr.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        parsedData = JSON.parse(jsonStr.substring(firstBrace, lastBrace + 1));
      } else {
        throw new Error('فشل تحليل استجابة الذكاء الاصطناعي إلى JSON صالح');
      }
    }

    const rawCheck = parsedData.multi_invoice_check || parsedData.multiInvoiceCheck || {};
    const candidates = Array.isArray(rawCheck.candidates) ? rawCheck.candidates
      .filter((candidate: any) => candidate && (candidate.position === 'top' || candidate.position === 'bottom'))
      .map((candidate: any) => ({
        position: candidate.position,
        issuerName: candidate.issuerName ? String(candidate.issuerName).trim() : '',
        invoiceNumber: candidate.invoiceNumber ? String(candidate.invoiceNumber).trim() : '',
        grandTotal: toOptionalNumber(candidate.grandTotal),
        confidence: Math.max(0, Math.min(1, Number(candidate.confidence ?? 0))),
      })) : [];
    const detectedCount = Math.max(
      Number(rawCheck.detected_count ?? rawCheck.detectedCount ?? (selectedPosition ? 2 : Math.max(candidates.length, 1))) || 0,
      candidates.length,
      selectedPosition ? 2 : 1
    );
    const multiInvoiceCheck = {
      detected_count: detectedCount,
      requires_user_selection: detectedCount > 1 && !selectedPosition,
      selected_position: selectedPosition || null,
      candidates,
    };
    if (multiInvoiceCheck.requires_user_selection) {
      return { multi_invoice_check: multiInvoiceCheck } as ExtractedInvoiceData;
    }

    const sanitized: ExtractedInvoiceData = {
      documentType: hasManualClassification
        ? normalizedManualType
        : normalizeDocumentType(parsedData.documentType),
      classificationReason: hasManualClassification
        ? `تصنيف يدوي (${normalizedManualType})${
            parsedData.classificationReason ? `: ${String(parsedData.classificationReason)}` : ''
          }`
        : parsedData.classificationReason
        ? String(parsedData.classificationReason)
        : '',
      invoiceNumber: parsedData.invoiceNumber ? String(parsedData.invoiceNumber) : '',
      invoiceDate: parsedData.invoiceDate ? String(parsedData.invoiceDate).trim() : '',
      day: parsedData.day ? String(parsedData.day).trim() : '',
      issuerName: parsedData.issuerName ? String(parsedData.issuerName).trim() : '',
      paymentMethod: parsedData.paymentMethod ? String(parsedData.paymentMethod).trim() : '',
      clientName: parsedData.clientName ? String(parsedData.clientName).trim() : '',
      issuerTaxId: parsedData.issuerTaxId ? String(parsedData.issuerTaxId).trim() : '',
      clientTaxId: parsedData.clientTaxId ? String(parsedData.clientTaxId).trim() : '',
      currency: parsedData.currency ? String(parsedData.currency).trim() : '',
      subtotal: toOptionalNumber(parsedData.subtotal),
      taxAmount: toOptionalNumber(parsedData.taxAmount),
      taxRate: toOptionalNumber(parsedData.taxRate),
      discount: toOptionalNumber(parsedData.discount),
      pricesIncludeTax: parsedData.pricesIncludeTax === true,
      additionalFees: Array.isArray(parsedData.additionalFees) ? parsedData.additionalFees.map((fee: any) => ({
        name: String(fee?.name || ''),
        amount: toOptionalNumber(fee?.amount),
        tax: toOptionalNumber(fee?.tax),
        total: toOptionalNumber(fee?.total),
      })) : [],
      additionalFeesTotal: 0,
      lineDiscountTotal: 0,
      grandTotal: toOptionalNumber(parsedData.grandTotal),
      cashSales: toOptionalNumber(parsedData.cashSales),
      networkSales: toOptionalNumber(parsedData.networkSales),
      notes: parsedData.notes ? String(parsedData.notes).trim() : '',
      items: Array.isArray(parsedData.items) ? parsedData.items : [],
      customFieldsExtracted:
        parsedData.customFieldsExtracted && typeof parsedData.customFieldsExtracted === 'object'
          ? parsedData.customFieldsExtracted
          : {},
    };

    const auditIssues: string[] = [];
    const unclearFields = new Set<string>(Array.isArray(parsedData.unclear_fields) ? parsedData.unclear_fields.map(String) : []);
    let lineDiscountTotal = 0;
    for (let index = 0; index < sanitized.items.length; index++) {
      const item = sanitized.items[index] || {};
      const quantity = toOptionalNumber(item.quantity);
      const unitPrice = toOptionalNumber(item.unitPrice);
      const base = quantity !== null && unitPrice !== null ? quantity * unitPrice : null;
      const discountType = item.discountType === 'percent' ? 'percent' : 'amount';
      const discountValue = toOptionalNumber(item.discountPercent ?? item.discount) ?? 0;
      const lineDiscount = base === null ? 0 : (discountType === 'percent' ? base * discountValue / 100 : discountValue);
      lineDiscountTotal += lineDiscount;
      if (discountType === 'percent' && (discountValue < 0 || discountValue > 100)) {
        auditIssues.push(`الصنف ${index + 1}: نسبة الخصم غير صالحة.`);
        unclearFields.add(`items[${index}].discountPercent`);
      }
      const itemTotal = toOptionalNumber(item.total);
      if (base !== null && itemTotal !== null) {
        const tax = toOptionalNumber(item.tax) ?? 0;
        const expected = base - lineDiscount + (sanitized.pricesIncludeTax ? 0 : tax);
        if (Math.abs(expected - itemTotal) > 0.05) {
          auditIssues.push(`الصنف ${index + 1}: إجمالي الصنف لا يطابق تفاصيله.`);
          unclearFields.add(`items[${index}].total`);
        }
      }
    }
    sanitized.additionalFeesTotal = (sanitized.additionalFees || []).reduce((sum, fee) => {
      if (fee.total !== null && fee.total !== undefined) return sum + Number(fee.total);
      return sum + Number(fee.amount || 0) + (sanitized.pricesIncludeTax ? 0 : Number(fee.tax || 0));
    }, 0);
    sanitized.lineDiscountTotal = lineDiscountTotal;
    if (sanitized.subtotal !== null && sanitized.grandTotal !== null) {
      const expected = sanitized.subtotal + (sanitized.pricesIncludeTax ? 0 : (sanitized.taxAmount || 0)) -
        (sanitized.discount || 0) + sanitized.additionalFeesTotal;
      if (Math.abs(expected - sanitized.grandTotal) > 0.05) {
        auditIssues.push('الإجمالي النهائي لا يطابق المجموع والضريبة والخصم والرسوم؛ يرجى التحقق يدوياً.');
        unclearFields.add('grandTotal');
      }
    }
    sanitized.auditNotes = auditIssues;
    sanitized.unclearFields = [...unclearFields];
    sanitized.math_audit = { issues: auditIssues };
    sanitized.needsHumanReview = auditIssues.length > 0 || unclearFields.size > 0 ||
      Number(parsedData.overall_confidence ?? 1) < 0.85;

    const imageSha256 = createHash('sha256').update(Buffer.from(cleanBase64, 'base64')).digest('hex');
    const invoiceIdentity = [
      sanitized.issuerTaxId,
      sanitized.issuerName.toLocaleLowerCase('en'),
      sanitized.invoiceNumber.toLocaleLowerCase('en'),
      sanitized.invoiceDate,
      sanitized.clientTaxId,
      sanitized.currency.toLocaleUpperCase('en'),
      sanitized.grandTotal === null ? '' : Number(sanitized.grandTotal).toFixed(2),
    ].map((value) => String(value ?? '').trim().replace(/\s+/g, ' ')).join('|');
    const hasStableIdentity = Boolean(
      sanitized.invoiceNumber || sanitized.issuerTaxId ||
      (sanitized.issuerName && sanitized.invoiceDate && sanitized.grandTotal !== null)
    );
    const invoiceDataFingerprint = hasStableIdentity
      ? createHash('sha256').update(invoiceIdentity).digest('hex')
      : '';
    const combinedFingerprint = createHash('sha256')
      .update(imageSha256 + '|' + invoiceDataFingerprint + '|' + (selectedPosition || 'single'))
      .digest('hex');
    sanitized.multi_invoice_check = {
      detected_count: detectedCount || 1,
      requires_user_selection: false,
      selected_position: selectedPosition || null,
      candidates,
    };
    sanitized.image_sha256 = imageSha256;
    sanitized.invoice_data_fingerprint = invoiceDataFingerprint;
    sanitized.fingerprint = combinedFingerprint;

    await logAiExtraction({
      invoiceId,
      modelName: activeModel,
      status: 'success',
      extractedData: sanitized,
      processingTimeMs: Date.now() - startedAt,
    });

    return sanitized;
  } catch (error: any) {
    const rawStatus = Number(error?.status || error?.statusCode || error?.code);
    let errMsg = error?.message || 'حدث خطأ أثناء معالجة الفاتورة بالذكاء الاصطناعي';
    let diagnosticStatus = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    if (rawStatus === 403 || /PERMISSION_DENIED|API key not valid|permission denied/i.test(errMsg)) {
      diagnosticStatus = 403;
      errMsg = `رفضت Google Gemini الطلب (403). تحقق من صلاحية GEMINI_API_KEY وتفعيل Gemini API للمشروع، ولا تستخدم مفتاح Supabase مكانه. النموذج المضبوط: ${activeModel}.`;
    } else if (
      rawStatus === 404 ||
      /model.*not found|not found.*model|unexpected model name format/i.test(errMsg)
    ) {
      diagnosticStatus = rawStatus === 400 ? 400 : 404;
      errMsg = `اسم نموذج Gemini "${activeModel}" غير مدعوم أو صيغته غير صالحة. استخدم اسماً صحيحاً مثل ${DEFAULT_GEMINI_MODEL}.`;
    } else if (rawStatus === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(errMsg)) {
      diagnosticStatus = 429;
      errMsg = 'تم بلوغ حصة Gemini أو حد الطلبات مؤقتاً (429). سيُعاد تشغيل المهام وفق سياسة المحاولة المحدودة؛ خفّض حجم الدفعات وانتظر تجدد الحصة.';
    }
    await logAiExtraction({
      invoiceId,
      modelName: activeModel,
      status: 'failed',
      errorMessage: errMsg,
      processingTimeMs: Date.now() - startedAt,
    });
    if (errMsg !== error?.message) {
      throw new ExtractionValidationError(errMsg, diagnosticStatus);
    }
    throw error;
  }
}
