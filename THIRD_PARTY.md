# حقوق الغير

رخصة المستودع، وهي رخصة جنو العمومية العامة، الإصدار الثالث، تشمل عمل عمر وحده. وما يلي من مواد الغير على شروط أصحابها.

## صفحات المصحف وألفاظه

صفحات مصحف المدينة، طبعة ١٤٤١هـ، بخط عثمان طه، من مجمع الملك فهد لطباعة المصحف الشريف. وبياناتها في الملفين:

```
client/public/mushaf/data/khdry_final.json
client/public/mushaf/quran-data.min.js
```

ورموز الصفحات وخطوطها وأسماء السور مأخوذة من هذا المستودع:

```
https://github.com/MohamadHajjRabee/quran-qcf4
```

وبياناته برخصة إم آي تي، ونصّها مع حق صاحبها في الملف:

```
client/public/mushaf/QURAN-QCF4-LICENSE.md
```

وملفات الخطوط من المستودع نفسه، أعدّ هذه النسخة منها أحمد الغريب، وهي في المجلدين:

```
client/public/fonts/
client/public/mushaf/fonts/
```

ولا تشملها رخصته، فهو يشترط لإعادة نشرها إذن أصحاب الحق الأصليين. والاعتماد فيها على إذن شفهي من المجمع، بلّغه الدكتور عبد الرحمن الشهري.

ومواضع الكلمات وألفاظها المقروءة مأخوذة من هذا المستودع:

```
https://github.com/zonetecde/mushaf-layout
```

ولم يُعلن صاحبه رخصة لبياناته، ولا مصدر ألفاظه.

## معاني غريب القرآن للخضيري، بإذن من مركز تفسير للدراسات القرآنية

من كتاب «السراج في بيان غريب القرآن» للدكتور الخضيري.

```
client/public/mushaf/data/khdry_final.json
client/public/mushaf/quran-data.min.js
```

بإذن شفهي من الدكتور عبد الرحمن الشهري، المدير العام لمركز تفسير للدراسات القرآنية. والإذن لهذا المشروع، فمن أراد أن يستعمله في غيره فليستأذن أصحابه.

## التفسيران

client/public/mushaf/data/tafsir/

«المختصر في تفسير القرآن الكريم»، و«تيسير الكريم الرحمن» لعبد الرحمن بن ناصر السعدي (ت. 1376هـ).
المصدر: Tafsir Center for Quranic Studies

https://tafsir.net

بترخيص CC BY 4.0:

https://creativecommons.org/licenses/by/4.0/

التعديل: تقسيم البيانات إلى ملف لكل سورة، وعرض حواشي المحقق مرقّمة في أسفل التفسير، وإبراز الكلمات المعلَّمة في المختصر، دون تغيير في حروف النص.

## خدمات خارجية يُتصل بها وقت التشغيل

- cdn.islamic.network: ملفات صوت تلاوة القرّاء آيةً آية، عند طلب الاستماع. يطلبها المصحف والأداة.
- fonts.googleapis.com وfonts.gstatic.com: خطوط الواجهة Amiri وAref Ruqaa وTajawal، عند فتح صفحة الأداة.
- خوادم قالب منصة مانوس: للدخول والإشعارات، لا يُتصل بها إلا إن ضُبطت لها متغيراتها. وفي القالب كذلك شفرة للخرائط وللنماذج اللغوية، عنوانها الافتراضي forge.butterfly-effect.dev وforge.manus.im، ولا تستعملها الأداة.
- huggingface.co: لا يتصل به العامل وقت التشغيل. يُنزَّل منه النموذج مرة واحدة مسبقًا بالمراجعة المذكورة في هذا الملف، ثم يُقرأ من المخزن المحلي وحده.

## نص الآيات، من مشروع تنزيل

```
shared/ayahTexts.json
```

نص تنزيل العثماني، الإصدار 1.1، برخصة المشاع الإبداعي، النسبة 3.0. أُخذ كما هو بلا تغيير، عن طريق الحزمة quran-transcript في إصدارها 0.6.1. ولا يجوز تغييره. وإشعار حقوقه كاملًا في هذا الملف:

shared/TANZIL-LICENSE.txt

وموقع المشروع:

https://tanzil.net

## ملفات مشتقة، ليس فيها نص قرآني

```
shared/waqfMarks.json
shared/indexOverrides.json
```

مواضع علامات الوقف وتجاوزات الفهرس، مستخرجة من نص تنزيل ومن ملف الخضري. فيها أرقام السور والآيات والكلمات ورموز العلامات فقط. وإشعار تنزيل يشملها:

shared/TANZIL-LICENSE.txt

## مكونات الواجهة، من شادسيإن

client/src/components/ui/

MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## ترقيع مكتبة ووتر

patches/wouter@3.7.1.patch

مكتبة ووتر برخصة Unlicense.

## قالب المشروع، من منصة مانوس

بُني الإيداع الأول للمشروع بقالب من منصة مانوس، ومنه ما في هذا المجلد:

server/_core/

وشروط مانوس أن صاحب الحساب يملك ما يصنعه بها:

https://help.manus.im/en/articles/13125514-do-i-own-the-assets-websites-images-videos-slides-generated-via-manus

## اعتماديات تُثبَّت ولا تُنشر هنا

- النموذج obadx/muaalem-model-v3_2 في مراجعته 01a1ef9fbe40d144ef845101e89ff924aed3fef5، برخصة إم آي تي. وهذه رخصته في المراجعة المثبتة، كما في بطاقته عندها.
- الحزمة quran-muaalem في إصدارها 0.2.2، برخصة إم آي تي. أما إصداراتها الأحدث فبرخصة أخرى من أصحابها، فلا تُرقَّ قبل قراءتها.
- الحزمة quran-transcript في إصدارها 0.6.1، برخصة إم آي تي.
- الإضافة vite-plugin-manus-runtime، ولا تعلن رخصة في سجل الحزم.
