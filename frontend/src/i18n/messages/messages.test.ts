import { describe, expect, it } from "vitest";
import { createInstance } from "i18next";
import englishMessages from "./en.json";
import arabicMessages from "./ar.json";
import englishSource from "./en.json?raw";
import arabicSource from "./ar.json?raw";

const collectText = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap(collectText);
};

const collectEntries = (
  value: unknown,
  prefix = "",
): Array<[string, string]> => {
  if (typeof value === "string") return [[prefix, value]];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, entry]) =>
    collectEntries(entry, prefix ? `${prefix}.${key}` : key),
  );
};

const interpolationNames = (value: string): string[] =>
  [...value.matchAll(/\{\{\s*([^},\s]+)[^}]*\}\}/g)]
    .map((match) => match[1])
    .sort();

describe("translation punctuation", () => {
  it.each([
    ["English", englishMessages],
    ["Arabic", arabicMessages],
  ])(
    "keeps %s user-facing list copy free of semicolons",
    (_language, messages) => {
      expect(collectText(messages).filter((text) => /[;؛]/.test(text))).toEqual(
        [],
      );
    },
  );

  it("keeps English field guidance translated into English", () => {
    const hints = Object.values(englishMessages.catalog.textAreaGuidance).map(
      (guidance) => guidance.hint,
    );
    expect(hints.filter((hint) => /[\u0600-\u06ff]/.test(hint))).toEqual([]);
  });

  it("keeps English and Arabic translation keys and interpolation variables aligned", () => {
    const english = new Map(collectEntries(englishMessages));
    const arabic = new Map(collectEntries(arabicMessages));

    expect([...english.keys()].sort()).toEqual([...arabic.keys()].sort());
    for (const [key, englishText] of english) {
      expect(interpolationNames(arabic.get(key) ?? ""), key).toEqual(
        interpolationNames(englishText),
      );
    }
  });

  it.each([
    ["English", englishMessages],
    ["Arabic", arabicMessages],
  ])(
    "keeps %s copy free of accidental repeated words",
    (_language, messages) => {
      const repeated = collectEntries(messages).filter(([, text]) => {
        const words = text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
        return words.some(
          (word, index) => index > 0 && word === words[index - 1],
        );
      });

      expect(repeated).toEqual([]);
    },
  );

  it("uses the reviewed Arabic catalog terminology", () => {
    expect(arabicMessages.catalog.schedule).toBe("الجدول الزمني");
    expect(arabicMessages.catalog.offerDescription).toContain("الفترة الزمنية");
    expect(arabicMessages.catalog.noneSpecified).toBe("غير محدد");
    expect(arabicMessages.catalog.deleteDepartmentWarning).toContain(
      "نوع سعر",
    );
    expect(arabicMessages.catalog.guidanceEditorDescription).toBe(
      "يؤدي الحفظ إلى إنشاء مسودة أو إعادة الإرشاد المعدّل إلى حالة المسودة، ولا يُنشر إلا بعد اعتماد مراجع سريري.",
    );
    expect(arabicMessages.catalog.guidanceSafetyHelp).toBe(
      "هذا مستوى الاستعجال الطبي المستخدم في التوجيه، وليس حالة تفعيل أو إلغاء تفعيل.",
    );
    expect(arabicMessages.catalog.apiErrors.department_rename_in_use).toContain(
      "أنواع الأسعار",
    );
  });

  it("keeps the billable-cost label unique before the tooltip section", () => {
    for (const source of [englishSource, arabicSource]) {
      const insightsStart = source.indexOf('"insights"');
      const tooltipsStart = source.indexOf('"tooltips"', insightsStart);
      const insightLabels = source.slice(insightsStart, tooltipsStart);
      expect(insightLabels.match(/"billableCost"\s*:/g) ?? []).toHaveLength(1);
    }
    expect(englishMessages.insights.billableCost).toBe("Billable cost");
    expect(arabicMessages.insights.billableCost).toBe(
      "التكلفة القابلة للفوترة",
    );
  });

  it("labels offer times as Jeddah time without exposing the technical timezone identifier", () => {
    expect(englishMessages.catalog.startsAtClinic).toBe(
      "Starts at (Jeddah time)",
    );
    expect(arabicMessages.catalog.startsAtClinic).toBe(
      "يبدأ في (بتوقيت جدة)",
    );
    expect(englishMessages.catalog.clinicTimeZoneHelp).toContain("Jeddah");
    expect(arabicMessages.catalog.clinicTimeZoneHelp).toContain("جدة");
    expect(englishMessages.catalog.clinicTimeZoneHelp).not.toContain("Riyadh");
    expect(arabicMessages.catalog.clinicTimeZoneHelp).not.toContain("الرياض");
  });

  it("keeps reviewed English and Arabic action copy", () => {
    expect(englishMessages.login.badge).toBe(
      "AI-powered clinic front desk",
    );
    expect(
      englishMessages.catalog.serviceSafetyLevels.clinician_directed,
    ).toBe("Clinician-directed");
    expect(arabicMessages.login.sendReset).toBe(
      "إرسال رابط إعادة التعيين",
    );
    expect(arabicMessages.appointmentsTable.complete).toBe("إكمال");
    expect(arabicMessages.appointmentsTable.noShow).toBe(
      "تسجيل عدم الحضور",
    );
    expect(arabicMessages.calendar.patientPhone).toBe("رقم هاتف المريض");
  });

  it("resolves health counts with grammatical singular and plural copy", async () => {
    const instance = createInstance();
    await instance.init({
      resources: {
        en: { translation: englishMessages },
        ar: { translation: arabicMessages },
      },
      lng: "en",
      fallbackLng: false,
      interpolation: { escapeValue: false },
    });

    expect(instance.t("insights.healthStuckRuns", { count: 1 })).toBe(
      "One AI run is stuck for more than five minutes.",
    );
    expect(instance.t("insights.healthStuckRuns", { count: 2 })).toBe(
      "2 AI runs are stuck for more than five minutes.",
    );
    expect(instance.t("insights.healthFailedMessages", { count: 2 })).toBe(
      "2 outbound messages failed during the last 24 hours.",
    );

    await instance.changeLanguage("ar");
    expect(instance.t("insights.healthStuckRuns", { count: 1 })).toBe(
      "توجد عملية ذكاء اصطناعي واحدة عالقة لأكثر من خمس دقائق.",
    );
    expect(instance.t("insights.healthStuckRuns", { count: 2 })).toBe(
      "توجد عمليتا ذكاء اصطناعي عالقتان لأكثر من خمس دقائق.",
    );
    expect(instance.t("insights.healthFailedMessages", { count: 3 })).toBe(
      "فشل إرسال 3 رسائل خلال آخر 24 ساعة.",
    );
  });
});
