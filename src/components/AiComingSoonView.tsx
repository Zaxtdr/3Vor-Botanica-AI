import { ArrowLeft, BookOpen, Camera, Stethoscope } from 'lucide-react';

export type ComingSoonFeature = 'scanner' | 'doctor';

interface AiComingSoonViewProps {
  feature: ComingSoonFeature;
  contextPlantLabel?: string | null;
  onExploreEncyclopedia: () => void;
  onSwitchFeature: (target: ComingSoonFeature) => void;
}

const FEATURE_COPY: Record<
  ComingSoonFeature,
  {
    kicker: string;
    title: string;
    subtitle: string;
    roadmapHeading: string;
    roadmapItems: Array<{ index: string; title: string; detail: string }>;
    otherFeature: ComingSoonFeature;
    otherFeatureLabel: string;
  }
> = {
  scanner: {
    kicker: 'AI Plant Scanner · อยู่ระหว่างการพัฒนา · Coming Soon',
    title: 'สแกนภาพและจำแนกพันธุ์ไม้ด้วย AI กำลังจะเปิดให้ใช้งานเร็วๆ นี้',
    subtitle:
      'ทีมงานกำลังพัฒนาความแม่นยำในการจดจำไม้ประดับยอดนิยมในประเทศไทย ทั้งไม้ใบด่าง ไม้ฟอกอากาศ และไม้ตลาดต้นไม้ เพื่อให้ผลการจำแนกพันธุ์และคำแนะนำการดูแลแม่นยำที่สุดก่อนเปิดใช้งานจริง',
    roadmapHeading: 'ความสามารถที่กำลังเตรียมเปิดให้บริการ',
    roadmapItems: [
      {
        index: '01.',
        title: 'จำแนกสายพันธุ์จากภาพถ่ายใบและลำต้น',
        detail: 'เทียบลักษณะใบและทรงพุ่มกับฐานข้อมูลไม้ประดับไทย พร้อมแสดงชื่อสามัญไทย ชื่อตลาด และชื่อวิทยาศาสตร์',
      },
      {
        index: '02.',
        title: 'ตรวจสอบอาการผิดปกติของใบเบื้องต้น',
        detail: 'ช่วยสังเกตสัญญาณใบเหลือง ขอบใบไหม้ จุดเชื้อรา หรือร่องรอยแมลงศัตรูพืชจากภาพถ่าย',
      },
      {
        index: '03.',
        title: 'เชื่อมต่อข้อมูลตรงสู่สารานุกรมและสวนของฉัน',
        detail: 'เปิดคู่มือแสง รดน้ำ เครื่องปลูก และเพิ่มต้นไม้ที่สแกนเข้าสู่ตารางดูแลส่วนตัวได้ในคลิกเดียว',
      },
    ],
    otherFeature: 'doctor',
    otherFeatureLabel: 'ดูความคืบหน้าฟีเจอร์ผู้ช่วยดูแลต้นไม้ AI',
  },
  doctor: {
    kicker: 'AI Plant Doctor · อยู่ระหว่างการพัฒนา · Coming Soon',
    title: 'หมอต้นไม้และผู้ช่วยดูแลต้นไม้ AI กำลังจะเปิดให้ใช้งานเร็วๆ นี้',
    subtitle:
      'เรากำลังพัฒนาผู้ช่วยสนทนาด้านการดูแลพรรณไม้เฉพาะทางสำหรับสภาพอากาศเขตร้อนของประเทศไทย เพื่อช่วยให้คำปรึกษาเรื่องดิน ปุ๋ย แสงแดด และวิธีฟื้นฟูต้นไม้อย่างตรงจุด',
    roadmapHeading: 'ความสามารถที่กำลังเตรียมเปิดให้บริการ',
    roadmapItems: [
      {
        index: '01.',
        title: 'วินิจฉัยปัญหาและอาการของต้นไม้รายกรณี',
        detail: 'วิเคราะห์สาเหตุใบเหลือง รากเน่า หรือการเติบโตช้า พร้อมแนวทางแก้ไขทีละขั้นตอนที่ทำตามได้จริง',
      },
      {
        index: '02.',
        title: 'คำแนะนำปรับสูตรดินและรอบรดน้ำตามฤดูกาลไทย',
        detail: 'แนะนำเครื่องปลูกที่หาได้ง่ายในไทยและการดูแลให้เหมาะกับหน้าร้อน หน้าฝน และห้องแอร์',
      },
      {
        index: '03.',
        title: 'เชื่อมบริบทกับต้นไม้ในสวนของคุณโดยตรง',
        detail: 'จดจำตำแหน่งวางกระถาง ขนาดกระถาง และประวัติการรดน้ำเพื่อให้คำแนะนำที่แม่นยำยิ่งขึ้น',
      },
    ],
    otherFeature: 'scanner',
    otherFeatureLabel: 'ดูความคืบหน้าฟีเจอร์สแกนพันธุ์ไม้ด้วย AI',
  },
};

export function AiComingSoonView({
  feature,
  contextPlantLabel,
  onExploreEncyclopedia,
  onSwitchFeature,
}: AiComingSoonViewProps) {
  const copy = FEATURE_COPY[feature];

  return (
    <div className="space-y-10">
      {/* Editorial Header & Main Statement */}
      <section className="grid items-stretch gap-8 border-b border-[#E4DDD0] pb-10 lg:grid-cols-12">
        <div className="flex flex-col justify-between space-y-6 lg:col-span-7 lg:py-2">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-[#14532D]">
              {feature === 'scanner' ? (
                <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Stethoscope className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{copy.kicker}</span>
            </div>

            <h1 className="max-w-2xl font-serif text-3xl font-semibold leading-tight tracking-tight text-[#1C1917] sm:text-4xl [text-wrap:balance]">
              {copy.title}
            </h1>

            <p className="max-w-2xl text-[15px] leading-relaxed text-[#44403C]">
              {copy.subtitle}
            </p>

            {contextPlantLabel && (
              <div className="rounded-lg border border-[#E4DDD0] bg-white p-4 text-sm leading-relaxed text-[#44403C]">
                <p className="text-xs font-medium text-[#14532D]">ต้นไม้ที่คุณสนใจ</p>
                <p className="mt-1 font-medium text-[#1C1917]">{contextPlantLabel}</p>
                <p className="mt-1 text-xs text-[#6B655B]">
                  ระหว่างรอเปิดให้บริการผู้ช่วย AI คุณสามารถดูคู่มือแสง รดน้ำ ปุ๋ย วัสดุปลูก
                  และโรคที่พบบ่อยของต้นไม้นี้ได้ครบถ้วนในสารานุกรมพรรณไม้
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-2">
            <button
              type="button"
              onClick={onExploreEncyclopedia}
              className="inline-flex items-center gap-2 rounded-lg bg-[#14532D] px-5 py-3 text-sm font-medium text-white hover:bg-[#114224] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#14532D]"
            >
              <ArrowLeft className="h-4 w-4" />
              กลับไปสำรวจสารานุกรมพรรณไม้
            </button>

            <button
              type="button"
              onClick={() => onSwitchFeature(copy.otherFeature)}
              className="py-2 text-sm font-medium text-[#1C1917] underline decoration-[#D6CEBE] underline-offset-4 hover:text-[#14532D] hover:decoration-[#14532D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copy.otherFeatureLabel}
            </button>
          </div>
        </div>

        {/* Right Column: Structured Upcoming Capabilities */}
        <aside className="rounded-xl border border-[#E4DDD0] bg-white p-6 lg:col-span-5 flex flex-col justify-between space-y-6">
          <div className="space-y-5">
            <div className="border-b border-[#E4DDD0] pb-3">
              <p className="text-xs font-medium text-[#6B655B]">แผนการพัฒนา · 3Vor Botanica AI</p>
              <h2 className="mt-1 font-serif text-xl font-semibold text-[#1C1917]">
                {copy.roadmapHeading}
              </h2>
            </div>

            <ol className="divide-y divide-[#E4DDD0]">
              {copy.roadmapItems.map((item) => (
                <li key={item.index} className="py-4 first:pt-0 last:pb-0 space-y-1.5">
                  <h3 className="text-sm font-semibold text-[#1C1917]">
                    <span className="mr-2 font-mono text-xs text-[#14532D] tabular-nums">
                      {item.index}
                    </span>
                    {item.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-[#57534E]">{item.detail}</p>
                </li>
              ))}
            </ol>
          </div>

          <div className="border-t border-[#E4DDD0] pt-4 text-xs text-[#6B655B]">
            เปิดให้ใช้งานได้ทันทีวันนี้: สารานุกรมพรรณไม้ · ค้นหาชื่อไทยและชื่อตลาด · หมวดหมู่ไม้ประดับ · คู่มือการดูแลครบทุกสายพันธุ์
          </div>
        </aside>
      </section>

      {/* Bottom Helpful Encyclopedia Highlights */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[#E4DDD0] bg-white p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-medium text-[#14532D]">
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>พร้อมใช้งานตอนนี้</span>
          </div>
          <h3 className="font-serif text-base font-semibold text-[#1C1917]">
            สารานุกรมพรรณไม้ครบวงจร
          </h3>
          <p className="text-xs leading-relaxed text-[#57534E]">
            ค้นหาได้ทั้งชื่อไทย ชื่อตลาดต้นไม้ ชื่ออังกฤษ และชื่อวิทยาศาสตร์ พร้อมข้อมูลแสง รดน้ำ ปุ๋ย และเครื่องปลูก
          </p>
        </div>

        <div className="rounded-xl border border-[#E4DDD0] bg-white p-5 space-y-2">
          <p className="text-xs font-medium text-[#14532D]">พร้อมใช้งานตอนนี้</p>
          <h3 className="font-serif text-base font-semibold text-[#1C1917]">
            หมวดหมู่และพรรณไม้แนะนำ
          </h3>
          <p className="text-xs leading-relaxed text-[#57534E]">
            เลือกดูตามสภาพแวดล้อมบ้านคุณ ทั้งไม้ใบด่าง ไม้ฟอกอากาศ มุมแสงน้อย มือใหม่เลี้ยงง่าย และปลอดภัยต่อสัตว์เลี้ยง
          </p>
        </div>

        <div className="rounded-xl border border-[#E4DDD0] bg-white p-5 space-y-2">
          <p className="text-xs font-medium text-[#14532D]">พร้อมใช้งานตอนนี้</p>
          <h3 className="font-serif text-base font-semibold text-[#1C1917]">
            คู่มือโรคและศัตรูพืชรายสายพันธุ์
          </h3>
          <p className="text-xs leading-relaxed text-[#57534E]">
            เปิดหน้ารายละเอียดต้นไม้แต่ละชนิดเพื่อดูวิธีรับมือโรครากเน่า เพลี้ยแป้ง ไรแดง และการดูแลตามฤดูกาลในไทย
          </p>
        </div>
      </section>
    </div>
  );
}
