/**
 * Lab sample data for local testing.
 *
 * Seeds lab departments → sub-departments → lab tests (each with a category)
 * into one hospital. Safe to re-run: everything is upserted on its unique key
 * (department code, sub-department code, test code), so a second run updates
 * rather than duplicates.
 *
 *   npx ts-node scripts/seed-lab-sample-data.ts            # every hospital
 *   npx ts-node scripts/seed-lab-sample-data.ts DMC002     # one hospital, by code
 */

import { PrismaClient, DepartmentStatus, SubDepartmentStatus, LabTestStatus } from '@prisma/client';

const prisma = new PrismaClient();

type TestSeed = {
  code: string;
  name: string;
  price: number;
  tat: string;
  requirements?: string;
  normalRange?: Record<string, string>;
};

type SubSeed = {
  name: string;
  code: string;
  description: string;
  category: string; // the lab test category shown as a card on the order screen
  tests: TestSeed[];
};

type DeptSeed = { name: string; code: string; description: string; subs: SubSeed[] };

const DATA: DeptSeed[] = [
  {
    name: 'Pathology',
    code: 'PATH',
    description: 'Clinical laboratory: blood, fluids and tissue',
    subs: [
      {
        name: 'Haematology',
        code: 'HAEM',
        description: 'Blood cell counts and coagulation',
        category: 'HAEMATOLOGY',
        tests: [
          { code: 'HAE-001', name: 'Complete Blood Count (CBC)', price: 800, tat: '2-4 hours', requirements: 'EDTA whole blood (purple top)',
            normalRange: { Hb: 'M 13-17 g/dL, F 12-15 g/dL', WBC: '4,000-11,000 /µL', Platelets: '150,000-400,000 /µL' } },
          { code: 'HAE-002', name: 'ESR', price: 300, tat: '1-2 hours', requirements: 'Citrate blood (black top)', normalRange: { ESR: 'M 0-15 mm/hr, F 0-20 mm/hr' } },
          { code: 'HAE-003', name: 'Prothrombin Time (PT/INR)', price: 700, tat: '2-4 hours', requirements: 'Citrate blood (light blue top)', normalRange: { PT: '11-13.5 sec', INR: '0.8-1.1' } },
          { code: 'HAE-004', name: 'APTT', price: 700, tat: '2-4 hours', requirements: 'Citrate blood (light blue top)', normalRange: { APTT: '25-35 sec' } },
          { code: 'HAE-005', name: 'Blood Group & Rh', price: 300, tat: '1 hour', requirements: 'EDTA whole blood' },
          { code: 'HAE-006', name: 'Peripheral Smear', price: 500, tat: '4-6 hours', requirements: 'EDTA whole blood' },
        ],
      },
      {
        name: 'Chemical Pathology',
        code: 'CHEM',
        description: 'Biochemistry of blood and body fluids',
        category: 'CHEMICAL PATH',
        tests: [
          { code: 'CHE-001', name: 'Blood Sugar Fasting', price: 200, tat: '1 hour', requirements: 'Fasting 8-10 hours, fluoride (grey top)', normalRange: { Glucose: '70-100 mg/dL' } },
          { code: 'CHE-002', name: 'Blood Sugar Random', price: 200, tat: '1 hour', requirements: 'Fluoride (grey top)', normalRange: { Glucose: '< 140 mg/dL' } },
          { code: 'CHE-003', name: 'HbA1c', price: 1500, tat: '24 hours', requirements: 'EDTA whole blood', normalRange: { HbA1c: '< 5.7 %' } },
          { code: 'CHE-004', name: 'Liver Function Tests (LFT)', price: 1500, tat: '4-6 hours', requirements: 'Serum (yellow top)',
            normalRange: { Bilirubin: '0.1-1.2 mg/dL', ALT: '7-56 U/L', ALP: '44-147 U/L' } },
          { code: 'CHE-005', name: 'Renal Function Tests (RFT)', price: 1200, tat: '4-6 hours', requirements: 'Serum (yellow top)',
            normalRange: { Urea: '15-45 mg/dL', Creatinine: '0.6-1.2 mg/dL' } },
          { code: 'CHE-006', name: 'Lipid Profile', price: 1800, tat: '6 hours', requirements: 'Fasting 12 hours, serum',
            normalRange: { Cholesterol: '< 200 mg/dL', Triglycerides: '< 150 mg/dL', HDL: '> 40 mg/dL', LDL: '< 100 mg/dL' } },
          { code: 'CHE-007', name: 'Serum Electrolytes', price: 1000, tat: '2-4 hours', requirements: 'Serum',
            normalRange: { Sodium: '135-145 mmol/L', Potassium: '3.5-5.1 mmol/L', Chloride: '98-107 mmol/L' } },
          { code: 'CHE-008', name: 'Serum Uric Acid', price: 500, tat: '4 hours', requirements: 'Serum', normalRange: { 'Uric Acid': 'M 3.4-7.0 mg/dL, F 2.4-6.0 mg/dL' } },
          { code: 'CHE-009', name: 'Thyroid Profile (T3, T4, TSH)', price: 2500, tat: '24 hours', requirements: 'Serum',
            normalRange: { TSH: '0.4-4.0 mIU/L', T4: '5-12 µg/dL', T3: '80-200 ng/dL' } },
        ],
      },
      {
        name: 'Microbiology',
        code: 'MICRO',
        description: 'Cultures, sensitivity and stains',
        category: 'MICROBIOLOGY',
        tests: [
          { code: 'MIC-001', name: 'Urine Culture & Sensitivity', price: 1500, tat: '48-72 hours', requirements: 'Mid-stream urine, sterile container' },
          { code: 'MIC-002', name: 'Blood Culture & Sensitivity', price: 2500, tat: '3-5 days', requirements: 'Blood culture bottle, before antibiotics' },
          { code: 'MIC-003', name: 'Sputum AFB Smear', price: 600, tat: '24 hours', requirements: 'Early morning sputum, 2 samples' },
          { code: 'MIC-004', name: 'Stool Culture', price: 1500, tat: '48-72 hours', requirements: 'Fresh stool, sterile container' },
          { code: 'MIC-005', name: 'Wound Swab Culture', price: 1500, tat: '48-72 hours', requirements: 'Sterile swab' },
        ],
      },
      {
        name: 'Histopathology',
        code: 'HISTO',
        description: 'Tissue biopsy and cytology',
        category: 'HIST PATHOLOGY',
        tests: [
          { code: 'HIS-001', name: 'Biopsy - Small', price: 3500, tat: '5-7 days', requirements: 'Tissue in 10% formalin' },
          { code: 'HIS-002', name: 'Biopsy - Large', price: 6000, tat: '7-10 days', requirements: 'Tissue in 10% formalin' },
          { code: 'HIS-003', name: 'Pap Smear', price: 1500, tat: '3-5 days', requirements: 'Cervical smear on fixed slide' },
          { code: 'HIS-004', name: 'FNAC', price: 3000, tat: '3-5 days', requirements: 'Fine needle aspirate' },
        ],
      },
      {
        name: 'General Lab',
        code: 'GEN',
        description: 'Routine urine, stool and screening tests',
        category: 'GENERAL LAB',
        tests: [
          { code: 'GEN-001', name: 'Urine Routine Examination', price: 300, tat: '1-2 hours', requirements: 'Fresh mid-stream urine' },
          { code: 'GEN-002', name: 'Stool Routine Examination', price: 300, tat: '1-2 hours', requirements: 'Fresh stool sample' },
          { code: 'GEN-003', name: 'Pregnancy Test (Urine)', price: 300, tat: '30 minutes', requirements: 'Early morning urine' },
          { code: 'GEN-004', name: 'HBsAg (Screening)', price: 600, tat: '1-2 hours', requirements: 'Serum' },
          { code: 'GEN-005', name: 'Anti-HCV (Screening)', price: 600, tat: '1-2 hours', requirements: 'Serum' },
          { code: 'GEN-006', name: 'Malaria Parasite (MP)', price: 300, tat: '1 hour', requirements: 'EDTA blood' },
          { code: 'GEN-007', name: 'Typhidot', price: 800, tat: '1-2 hours', requirements: 'Serum' },
        ],
      },
    ],
  },
  {
    name: 'Radiology',
    code: 'RAD',
    description: 'Diagnostic imaging',
    subs: [
      {
        name: 'X-Ray',
        code: 'XRAY',
        description: 'Plain radiography',
        category: 'X-RAY',
        tests: [
          { code: 'XRY-001', name: 'X-Ray Chest PA View', price: 800, tat: '1 hour' },
          { code: 'XRY-002', name: 'X-Ray Abdomen Erect', price: 800, tat: '1 hour' },
          { code: 'XRY-003', name: 'X-Ray Knee AP/Lateral', price: 1000, tat: '1 hour' },
          { code: 'XRY-004', name: 'X-Ray Lumbar Spine AP/Lateral', price: 1200, tat: '1 hour' },
          { code: 'XRY-005', name: 'X-Ray Hand/Wrist', price: 800, tat: '1 hour' },
        ],
      },
      {
        name: 'Ultrasound',
        code: 'US',
        description: 'Ultrasonography',
        category: 'ULTRASOUND', // a custom (non-predefined) category, to exercise the "Other" path
        tests: [
          { code: 'USG-001', name: 'Ultrasound Abdomen', price: 1500, tat: '1 hour', requirements: 'Fasting 6 hours' },
          { code: 'USG-002', name: 'Ultrasound Pelvis', price: 1500, tat: '1 hour', requirements: 'Full bladder' },
          { code: 'USG-003', name: 'Obstetric Ultrasound', price: 1800, tat: '1 hour' },
          { code: 'USG-004', name: 'Ultrasound KUB', price: 1500, tat: '1 hour', requirements: 'Full bladder' },
        ],
      },
    ],
  },
  {
    name: 'Cardiology',
    code: 'CARD',
    description: 'Cardiac diagnostics',
    subs: [
      {
        name: 'ECG',
        code: 'ECG',
        description: 'Electrocardiography',
        category: 'CARDIAC',
        tests: [
          { code: 'CAR-001', name: 'ECG (12 Lead)', price: 500, tat: '30 minutes' },
          { code: 'CAR-002', name: 'Exercise Tolerance Test (ETT)', price: 4000, tat: '2 hours', requirements: 'Light meal 2 hours before; walking shoes' },
        ],
      },
      {
        name: 'Echocardiography',
        code: 'ECHO',
        description: 'Cardiac ultrasound and cardiac markers',
        category: 'CARDIAC',
        tests: [
          { code: 'CAR-003', name: 'Echocardiography', price: 3500, tat: '1 hour' },
          { code: 'CAR-004', name: 'Troponin I', price: 2000, tat: '1 hour', requirements: 'Serum', normalRange: { 'Troponin I': '< 0.04 ng/mL' } },
          { code: 'CAR-005', name: 'CK-MB', price: 1500, tat: '2 hours', requirements: 'Serum', normalRange: { 'CK-MB': '< 25 U/L' } },
        ],
      },
    ],
  },
];

async function main() {
  const hospitalCode = process.argv[2];
  const hospitals = await prisma.hospital.findMany({
    where: hospitalCode ? { code: hospitalCode } : {},
    orderBy: { code: 'asc' },
  });
  if (!hospitals.length) throw new Error(`Hospital with code ${hospitalCode} not found`);
  for (const hospital of hospitals) await seedHospital(hospital);
}

async function seedHospital(hospital: { id: string; name: string; code: string }) {
  console.log(`\n=== Seeding lab sample data into ${hospital.name} (${hospital.code}) ===`);

  let tests = 0;
  for (const d of DATA) {
    const dept = await prisma.department.upsert({
      where: { hospitalId_code: { hospitalId: hospital.id, code: d.code } },
      update: { name: d.name, description: d.description, status: DepartmentStatus.ACTIVE },
      create: { hospitalId: hospital.id, name: d.name, code: d.code, description: d.description },
    });
    console.log(`\n${dept.name} [${dept.code}]`);

    for (const s of d.subs) {
      const sub = await prisma.subDepartment.upsert({
        where: { departmentId_code: { departmentId: dept.id, code: s.code } },
        update: { name: s.name, description: s.description, status: SubDepartmentStatus.ACTIVE },
        create: { departmentId: dept.id, name: s.name, code: s.code, description: s.description },
      });

      for (const t of s.tests) {
        const data = {
          departmentId: dept.id,
          subDepartmentId: sub.id,
          testName: t.name,
          testCategory: s.category,
          description: `${s.name} - ${t.name}`,
          price: t.price,
          turnaroundTime: t.tat,
          requirements: t.requirements ?? null,
          normalRange: t.normalRange ?? undefined,
          status: LabTestStatus.ACTIVE,
        };
        await prisma.labTest.upsert({
          where: { hospitalId_testCode: { hospitalId: hospital.id, testCode: t.code } },
          update: data,
          create: { hospitalId: hospital.id, testCode: t.code, ...data },
        });
        tests++;
      }
      console.log(`  ${sub.name} [${sub.code}] -> ${s.category}: ${s.tests.length} tests`);
    }
  }
  console.log(`\nDone: ${DATA.length} departments, ${DATA.reduce((n, d) => n + d.subs.length, 0)} sub-departments, ${tests} tests.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
