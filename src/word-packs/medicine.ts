// Medical words: see word-packs.ts for how `words` and `parts` are read.
// Most medical terms are built from Greek and Latin pieces: a body part,
// then what is wrong with it or done to it (cholecyst + ectomy, gastr + o +
// enter + itis, hepat + o + megaly). The pieces cover thousands of words a
// list would miss.
import type { PackData } from "../word-packs";
import { speciesNames } from "./species";

const pack: PackData = {
  words: `
    anaemia anemia anaemic anemic haemorrhage+v hemorrhage+v haemorrhagic hemorrhagic haemoglobin hemoglobin
    haematoma+s hematoma+s oedema edema oedematous edematous oesophagus esophagus oesophageal esophageal
    oestrogen+s estrogen+s oestrogenic estrogenic paediatric+s pediatric+s paediatrician+s pediatrician+s
    orthopaedic+s orthopedic+s gynaecology gynecology gynaecologist+s gynecologist+s gynaecological gynecological
    anaesthesia anesthesia anaesthetic+s anesthetic+s anaesthetist+s anesthetist+s anesthesiologist+s
    diarrhoea diarrhea leukaemia leukemia septicaemia septicemia ischaemia ischemia ischaemic ischemic
    tachycardia bradycardia arrhythmia+s arrhythmic dysrhythmia+s fibrillation+s defibrillator+s defibrillate+v
    myocardial myocardium pericardium pericardial endocardium endocardial atrial ventricular atrioventricular
    sinoatrial aortic mitral tricuspid pulmonic stenosis stenoses stenotic regurgitation angina infarct+s
    infarction+s atherosclerosis atherosclerotic arteriosclerosis thrombus thrombi thrombotic thromboembolism
    embolus emboli embolism+s embolic aneurysm+s aneurysmal vasculitis vasculature vasodilation vasodilator+s
    vasoconstriction vasoconstrictor+s hypertension hypertensive hypotension hypotensive normotensive
    hyperlipidaemia hyperlipidemia dyslipidaemia dyslipidemia hypercholesterolaemia hypercholesterolemia
    diabetes diabetic+s hyperglycaemia hyperglycemia hypoglycaemia hypoglycemia insulin glucagon glycated hba1c
    ketoacidosis ketosis nephropathy neuropathy retinopathy
    sepsis septic bacteraemia bacteremia viraemia viremia comorbidity comorbidities comorbid multimorbidity
    aetiology etiology aetiologies etiologies pathogenesis pathophysiology pathophysiological
    prognosis prognoses prognostic diagnose+v diagnosis diagnoses differential+s
    sequela sequelae prodrome+s prodromal idiopathic iatrogenic nosocomial congenital
    acute chronic subacute remission+s relapse+v exacerbation+s
    contraindication+s contraindicated pharmacokinetic+s pharmacokinetics pharmacodynamic+s pharmacodynamics
    bioavailability bioavailable half-life titrate+v analgesic+s analgesia antipyretic+s anti-inflammatory
    nsaid nsaids opioid+s opiate+s benzodiazepine+s anticoagulant+s anticoagulation antiplatelet+s
    antihypertensive+s antiemetic+s antihistamine+s antibiotic+s antimicrobial+s antiviral+s antifungal+s
    antiretroviral+s antidepressant+s antipsychotic+s anxiolytic+s anticonvulsant+s antiepileptic+s
    corticosteroid+s glucocorticoid+s mineralocorticoid+s immunosuppressant+s immunosuppression immunosuppressive
    chemotherapy chemotherapeutic radiotherapy immunotherapy immunotherapies
    statin+s beta-blocker+s diuretic+s
    intravenous intravenously intramuscular intramuscularly subcutaneous subcutaneously intradermal intrathecal
    sublingual transdermal parenteral enteral perioperative preoperative postoperative intraoperative
    laparoscopy laparoscopic arthroscopy arthroscopic endoscopy endoscopic colonoscopy bronchoscopy
    intubate+v intubation extubate+v extubation catheter+s catheterize+v catheterization cannula+s cannulate+v
    tracheostomy tracheotomy
    auscultation auscultate+v palpation palpate+v percussion
    triage+v outpatient+s inpatient+s ambulatory
    mri ct ecg ekg eeg emg
    dyspnoea dyspnea orthopnoea orthopnea apnoea apnea tachypnoea tachypnea syncope syncopal vertigo
    paraesthesia paresthesia paraesthesiae paresthesias dysphagia dysphasia aphasia ataxia ataxic
    hemiplegia hemiplegic paraplegia paraplegic quadriplegia tetraplegia hemiparesis
    pruritus pruritic urticaria erythema erythematous petechiae purpura
    jaundice icterus ascites hepatomegaly splenomegaly cachexia malaise
    alzheimer's parkinson's parkinsonism dementia+s delirium
    schizophrenia schizophrenic bipolar psychosis psychoses psychotic
    neoplasm+s neoplastic neoplasia malignancy malignancies malignant benign metastasis metastases metastatic
    metastasize+v carcinoma+s adenocarcinoma+s sarcoma+s lymphoma+s melanoma+s myeloma+s glioma+s glioblastoma+s
    leukaemic leukemic oncologist+s oncology oncological
    biopsy biopsies histology histological histopathology histopathological cytology cytological
    ultrasonography sonography echocardiogram+s echocardiography
    phlebotomy venepuncture venipuncture
    sternum sternal clavicle+s clavicular scapula scapulae humerus humeri radius radii ulna ulnae carpal+s
    metacarpal+s phalanx phalanges femur femora femoral tibia tibiae tibial fibula fibulae patella patellae patellar
    tarsal+s metatarsal+s calcaneus vertebra vertebrae vertebral cervical thoracic lumbar sacral sacrum coccyx
    cranium cranial mandible mandibular maxilla maxillary
    duodenum duodenal jejunum ileum ileal caecum cecum colonic rectal anorectal sigmoid
    pancreas pancreatic hepatic biliary cholestasis cholestatic renal nephron+s glomerulus glomeruli glomerular
    ureter+s urethra urethral cystic prostatic
    alveolus alveoli alveolar bronchus bronchi bronchial bronchiole+s pleura pleural
    thyroid parathyroid adrenal pituitary hypothalamus hypothalamic
    cerebellum cerebellar cerebral cortical subcortical hippocampus hippocampal amygdala thalamus thalamic
    meninges meningeal
    mellitus percutaneous transmural biventricular cardiogenic malabsorption autoinflammatory granulomatous granuloma+s mucosa mucosal metaplasia ulcerative calculous acalculous
    myocarditis pericarditis pleuropericarditis tamponade bronchiectasis bronchiolitis empyema cholangitis cholangiocarcinoma cholelithiasis hydronephrosis
    hyponatremia hyponatraemia hypernatremia hypernatraemia hyperkalemia hyperkalaemia hypokalemia hypokalaemia proteinuria creatinine troponin+s angiotensin renin aldosterone vasopressin
    catecholamine+s homocysteine lipoprotein+s neprilysin erythropoietin hepcidin fibrinolysis thromboembolic hypercoagulable
    radiograph+s radiography angiography fluoroscopy cannulation ileus odynophagia photophobia sclera episclera hepatobiliary retroperitoneal parenchymal subclinical seronegative
    enthesitis sacroiliitis ankylosing panniculitis cheilitis candidiasis amyloidosis myopathy myopathies neuropathies sensorineural subarachnoid ostomy strictureplasty fistula fistulae fistulas
    immunocompromised immunomodulator+s multidrug multifactorial pathologic arteriovenous resynchronization resynchronisation cardioverter+s readmission+s comorbid
    clopidogrel ticagrelor sulfasalazine mesalamine mesalazine azathioprine mercaptopurine thiopurine+s infliximab adalimumab certolizumab natalizumab etanercept ustekinumab vedolizumab
    spironolactone eplerenone digoxin hydralazine thiazide+s doxycycline amoxicillin azithromycin clarithromycin ceftriaxone vancomycin metformin atorvastatin rosuvastatin simvastatin
    furosemide bisoprolol metoprolol ramipril lisinopril enalapril losartan valsartan sacubitril apixaban rivaroxaban warfarin heparin enoxaparin isotretinoin
  `,
  parts: {
    greek: true,
    prefixes: `
      a an ana anti brady tachy dys eu hyper hypo hemi peri endo epi exo intra inter extra trans sub supra
      pre post para poly oligo pan neo macro micro mega
    `,
    roots: `
      abdomin aden adip adren angi aort arter arteri arthr ather bronch bronchi burs
      carcin cardi cephal cerebr cervic chol cholecyst choledoch chondr col colon colp cost crani cyst cyt
      dacry dent derm dermat duoden encephal enter erythr esophag oesophag fasci fibr gastr gingiv gloss glomerul gluc glyc gynec gynaec
      hem haem hemat haemat hepat herni hidr hist hyster ile ili ischi jejun kerat lapar laryng leuk lip lith lymph lymphaden
      mamm mast mening men my myel myc myring nas necr nephr neur ocul odont onc onych oophor ophthalm opt orchi or
      oste ot ovari pancreat path ped paed pelv pericardi perine periton phag pharyng phleb phren pleur pneum pneumon
      proct prostat psych pulmon py pyel rect ren retin rhin salping sarc scler splen spondyl steat stern stomat
      tend tendin ten thorac thromb thym thyr thyroid trache tympan ur ureter urethr urin uter vas vascul ven vesic
      viscer
    `,
    suffixes: `
      itis ectomy otomy ostomy tomy stomy plasty pexy rrhaphy scopy scope scopic graphy gram graph metry
      algia dynia emia aemia osis oses iasis megaly malacia penia philia phobia plegia paresis ptosis rrhea rrhoea
      rrhagia rrhage sclerosis stenosis trophy oma omas genic genesis logy logist logists logical lysis lytic
      cele centesis cyte cytes pathy pathic phagia phasia pnea pnoea tripsy uria emesis
      al ic ac ous ary eal ial
    `,
  },
  // Infections are named by their species (Streptococcus pneumoniae).
  allows: speciesNames,
  // About 77,000 more terms, drug names among them: the English medical
  // terms list (medical-terms/README.md), less the words Harper knows.
  list: () => import("./medical-terms/words.txt?raw").then((m) => m.default),
};

export default pack;
