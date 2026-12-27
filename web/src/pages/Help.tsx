import { ReactNode, useEffect } from 'react';
import { useLocation } from 'react-router';
import { Card } from '../ui/kit';

const Topic = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <div id={id} className="scroll-mt-6"><Card className="space-y-2"><h2>{title}</h2>{children}</Card></div>
);
const steps = 'list-decimal space-y-1 ps-6';

export function Help() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);
  return (
    <div className="max-w-3xl space-y-6">
      <h1>المساعدة</h1>
      <Topic id="install" title="تثبيت التطبيق على الجوال">
        <ol className={steps}>
          <li>افتح المنصة من جوال أندرويد واضغط «تنزيل APK».</li>
          <li>افتح الملف بعد ما ينزل.</li>
          <li>إذا طلب الجوال السماح بالتثبيت من هذا المصدر، وافق عليه.</li>
        </ol>
        <p className="text-muted">ممكن يظهر تنبيه من Google Play Protect لأن التطبيق مو من المتجر. وملفات APK ما تشتغل على الآيفون.</p>
      </Topic>
      <Topic id="signing" title="التوقيع الدائم">
        <p>التوقيع هو هوية التطبيق. بدون توقيع دائم، لازم تحذف النسخة القديمة من الجوال قبل ما تثبت الجديدة.</p>
        <ol className={steps}>
          <li>افتح المستودع في GitHub، ثم <bdi>Settings</bdi>، ثم <bdi>Secrets and variables</bdi>، ثم <bdi>Actions</bdi>.</li>
          <li>اضغط <bdi>New repository secret</bdi>.</li>
          <li>اكتب الاسم: <bdi><code>SIGNING_PASSWORD</code></bdi></li>
          <li>في القيمة حط كلمة مرور عشوائية من 24 حرف أو أكثر، واحفظها عندك في مكان آمن.</li>
        </ol>
        <p className="text-muted">لا تغيّر هذه القيمة بعدين، ولا تحذف الإصدار <bdi>signing-key</bdi> من صفحة Releases.</p>
      </Topic>
      <Topic id="engine" title="ربط محرك البناء">
        <ol className={steps}>
          <li>في GitHub افتح إعدادات حسابك، ثم <bdi>Developer settings</bdi>، ثم <bdi>Fine-grained tokens</bdi>.</li>
          <li>أنشئ مفتاحًا لهذا المستودع فقط، بصلاحية <bdi>Actions: Read and write</bdi>.</li>
          <li>أضفه في إعدادات الاستضافة باسم <bdi><code>GITHUB_TOKEN</code></bdi>، ثم ارجع لصفحة الإعدادات واضغط «فحص الاتصال».</li>
        </ol>
      </Topic>
      <Topic id="live" title="التحديث عن بُعد">
        <p>من صفحة المشروع تقدر تغيّر رابط الموقع أو تظهر بانر أو رسالة في التطبيقات المثبتة.</p>
        <ul className="list-disc space-y-1 ps-6">
          <li>يشتغل في النسخ اللي انبنت بعد إضافة هذه الميزة. النسخ الأقدم تحتاج إعادة بناء وتثبيت مرة واحدة.</li>
          <li>التطبيق يفحص التحديث عند فتحه، وأول مرة ممكن تتأخر دقيقة لأن الاستضافة المجانية تنام.</li>
          <li>إذا بنيت إصدارًا جديدًا، يطلع للمستخدمين زر تحديث داخل التطبيق. الجوال يطلب موافقتهم قبل التثبيت.</li>
          <li>الاسم والأيقونة والألوان والصلاحيات ما تتغير إلا بإصدار جديد.</li>
        </ul>
      </Topic>
      <Topic id="limits" title="وش يقدر يسوي التطبيق ووش ما يقدر">
        <ul className="list-disc space-y-1 ps-6">
          <li>يعرض موقعك كاملًا، ويدعم رفع الملفات والتنزيل وزر الرجوع.</li>
          <li>الروابط لمواقع ثانية تفتح في المتصفح. لذلك تسجيل الدخول بحساب Google داخل التطبيق غالبًا ما يشتغل.</li>
          <li>تطبيقات الروابط تحتاج إنترنت، وتطبيقات HTML تشتغل بدونه. الإشعارات غير مدعومة في هذه النسخة.</li>
          <li>الكاميرا والموقع والقفل بالبصمة والمشاركة والاهتزاز تفعّلها لكل تطبيق من «تعديل البيانات»، ثم تعيد البناء.</li>
          <li>أي تحديث في موقعك يظهر في التطبيق مباشرة بدون إعادة بناء.</li>
        </ul>
      </Topic>
    </div>
  );
}
