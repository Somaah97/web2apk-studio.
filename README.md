<div dir="rtl">

# Web2APK Studio

منصة عربية تحوّل رابط أي موقع إلى تطبيق أندرويد (APK) جاهز للتثبيت. البناء يتم في السحابة، وما تحتاج أي برنامج على جهازك.

## التشغيل المجاني

تحتاج ثلاثة حسابات مجانية: GitHub وNeon (قاعدة البيانات) وRender (الاستضافة).

**1. قاعدة البيانات**

- سجّل في [neon.com](https://neon.com) وأنشئ مشروعًا جديدًا.
- اضغط Connect وانسخ الرابط اللي يبدأ بـ `postgresql://`.

**2. مفتاح GitHub**

- افتح [صفحة إنشاء المفتاح](https://github.com/settings/personal-access-tokens/new).
- في Repository access اختر Only select repositories ثم هذا المستودع.
- في Permissions أضف Actions بصلاحية Read and write.
- أنشئ المفتاح وانسخه. له تاريخ انتهاء، وبعده تحتاج تنشئ واحد جديد.

**3. التوقيع الدائم (مهم قبل ما توزع التطبيق)**

- في المستودع افتح Settings ثم Secrets and variables ثم Actions.
- أضف secret باسم `SIGNING_PASSWORD` وقيمته 24 حرفًا عشوائيًا أو أكثر.
- احفظ القيمة عندك، ولا تغيّرها بعدين، ولا تحذف الإصدار `signing-key` من Releases.

**4. الاستضافة**

- سجّل في [render.com](https://render.com) بحساب GitHub.
- اختر New ثم Blueprint ثم هذا المستودع.
- عبّي القيم الثلاث:

| الاسم | القيمة |
| --- | --- |
| `DATABASE_URL` | الرابط من الخطوة 1 |
| `GITHUB_TOKEN` | المفتاح من الخطوة 2 |
| `APP_PASSWORD` | كلمة مرور من اختيارك (10 أحرف أو أكثر) تدخل بها للمنصة |

## بناء APK بدون المنصة

من تبويب Actions اختر Build APK ثم Run workflow، واكتب الرابط واسم التطبيق. بعد ما يخلص البناء تلقى الملف أسفل صفحة العملية.

## الحدود المجانية

راجعناها في ديسمبر 2026، وممكن تتغير.

| الخدمة | الحد |
| --- | --- |
| GitHub Actions | مجاني للمستودع العام. للخاص: 2000 دقيقة شهريًا و500 ميجابايت للملفات |
| Render | 750 ساعة شهريًا، وينام بعد 15 دقيقة بدون استخدام ثم يحتاج حوالي دقيقة ليرجع |
| Neon | 1 جيجابايت و100 ساعة معالجة شهريًا |

ملفات APK تنحفظ 30 يومًا، وبعدها تقدر تعيد البناء.

**الخصوصية:** إذا كان المستودع عامًا، أي شخص عنده حساب GitHub يقدر يشوف سجلات البناء وينزّل ملفات APK. خلّه خاصًا (Private) إذا ما تبي أحد يشوفها.

## للمطورين

| المجلد | المحتوى |
| --- | --- |
| `engine/` | قالب أندرويد (Kotlin وWebView) وسكربتات التجهيز والتوقيع |
| `.github/workflows/build-apk.yml` | محرك البناء السحابي |
| `server/` | NestJS وPostgreSQL |
| `web/` | React وTypeScript وTailwind |

</div>

```bash
cp .env.example .env   # fill it in
npm ci && npm run build
node --env-file=.env server/dist/src/main.js
npm test               # needs PostgreSQL; see TEST_DATABASE_URL in server/test/api.test.ts
```

- Builds go through the `BuildEngine` contract in `server/src/builds/engine.ts`. A dedicated build server, or a Redis/BullMQ queue, is a second implementation of it. PostgreSQL holds the job state today, so Redis is not needed yet.
- `users`, roles and per-user build limits already exist in the database. Sign-up and password reset do not.
