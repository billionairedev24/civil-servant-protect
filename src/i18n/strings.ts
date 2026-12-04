// Civil Servant Protect — UI string table.
//
// Ported from the design bundle's csp-i18n.js, with the v3 additions (sponsor
// rails, identity check, payment and contribution copy) merged in — the bundle
// applied those at runtime from a second block, which is not something a build
// should have to re-do on every load.
//
// Machine-drafted translations. Every non-English line needs a native-speaker
// review before any pilot; Hausa/Yoruba/Igbo scheme and payment vocabulary in
// particular, and Igbo/Yoruba strings run ~20% longer than English so layouts
// have to stretch.
//
// Phase 4: `pay_sub`, `pay_if_body`, `pay_move_body` and `home_pay_sub` carry
// the English text in every locale until the translation pass re-translates
// them — the card-fallback copy they replaced described a rail that no
// longer exists, and a wrong-language truth beats a fluent fiction.
//
// Keep this the single source of member-facing copy — screens read it through
// useT(), and no user-visible string should be inlined in a component.

export const LANGS = [
  ['en', 'English', 'EN'],
  ['ha', 'Hausa', 'HA'],
  ['yo', 'Yorùbá', 'YO'],
  ['ig', 'Igbo', 'IG'],
  ['pcm', 'Pidgin', 'PCM'],
] as const

export type Lang = (typeof LANGS)[number][0]

export interface Strings {
  tagline: string
  continue: string
  back: string
  or: string
  /** List separator for "A and B" — payee names are joined at render time. */
  and: string
  size_note: string
  signin_title: string
  signin_sub: string
  google: string
  phone_btn: string
  bene_title: string
  bene_sub: string
  hr_title: string
  hr_sub: string
  ussd_note: string
  phone_title: string
  phone_sub: string
  phone_label: string
  send_code: string
  otp_title: string
  otp_sub: string
  resend: string
  wrong_code: string
  voice_fallback: string
  bio_title: string
  bio_sub: string
  bio_on: string
  bio_later: string
  step: string
  e0_title: string
  e0_sub: string
  e0_wrong: string
  e1_title: string
  e1_sub: string
  e2_title: string
  e2_sub: string
  add_person: string
  done_title: string
  done_sub: string
  your_id: string
  id_note: string
  go_home: string
  greeting: string
  if_you_die: string
  paid_to: string
  accident_amount: string
  see_cover: string
  report_accident: string
  report_sub: string
  make_claim: string
  claim_sub: string
  claim_status: string
  claim_status_sub: string
  attention: string
  confirm_benes: string
  confirm_benes_sub: string
  offline_note: string
  card_title: string
  card_sub: string
  csp_id: string
  in_force: string
  scan_note: string
  save_phone: string
  share_hr: string
  device: string
  trusted: string
  device_note: string
  cover_title: string
  cover_sub: string
  disclaimer: string
  benes_title: string
  benes_sub: string
  shares_title: string
  confirm_correct: string
  ask_again: string
  /** Web beneficiary editor: total line, stated rather than silently corrected. */
  benes_total_ok: string
  benes_total_off: string
  /** A named person holding no share — a hard block on save, in words. */
  benes_unshared_one: string
  benes_unshared_many: string
  /** Per-row flag on a 0% person. */
  benes_zero_flag: string
  benes_save: string
  benes_saving: string
  benes_undo: string
  benes_saved: string
  benes_refused: string
  benes_remove: string
  benes_add_now: string
  /** Screen-reader label for one person's share input. */
  benes_share_of: string
  benes_name_label: string
  benes_relation_label: string
  benes_share_label: string
  benes_add_hint: string
  /** Save refuses a set with a person missing a name or a relation. */
  benes_missing_name: string
  acc_title: string
  saved_note: string
  call_us: string
  docs_note: string
  funeral_first: string
  funeral_first_sub: string
  claim_ref: string
  assessor_note: string
  funeral_benefit: string
  now_title: string
  now_head: string
  now_body: string
  msg_assessor: string
  separate_title: string
  separate_sub: string
  audit_note: string
  paid_title: string
  paid_sub: string
  across_months: string
  recent: string
  deduction: string
  download: string
  fam_title: string
  fam_sub: string
  add_family: string
  new_total: string
  new_total_sub: string
  language: string
  bene_page_title: string
  bene_page_sub: string
  their_id: string
  your_number: string
  no_id_note: string
  start_funeral: string
  funeral_target: string
  acc_q: string[]
  acc_o: string[][]
  acc_send: string
  cl_q: string[]
  cl_h: string[]
  cl_o: string[][]
  cl_cta: string[]
  sched: string[]
  stages: string[]
  stage_when: string[]
  tabs: string[]
  rec_k: string[]
  more_i: string[]
  docs_n: string[]
  docs_s: string[]
  docs_a: string[]
  sum_k: string[]
  fam_n: string[]
  sp_title: string
  sp_sub: string
  sp_o: string[]
  sp_d: string[]
  sp_note: string
  vf_title: string
  vf_sub: string
  vf_k: string[]
  vf_v: string[]
  vf_s: string[]
  vf_note: string
  vf_cta: string
  pay_title: string
  pay_sub: string
  pay_primary: string
  pay_p_head: string
  pay_p_body: string
  pay_if_title: string
  pay_if_body: string
  /** The grace timeline under "if the deduction does not come". Three segments:
      the collection attempt, the wait, the grace period. */
  pay_grace: string[]
  pay_move_title: string
  pay_move_body: string
  pay_next: string
  src: string[]
  /** Mono source label on a ledger row that is still waiting. `sponsor.ledger`
      supplies the cleared case, because that one is a payroll identifier
      rather than prose. */
  ct_src_pending: string
  ct_note: string
  ct_legend: string[]
  home_pay_head: string
  home_pay_sub: string
  home_pay_ok: string
  more_pay: string
}

export const STRINGS: Record<Lang, Strings> = {
  en: {
    tagline: "Protection for you and your family, paid from your payslip.",
    continue: "Continue",
    back: "Back",
    or: "OR",
    and: "and",
    size_note: "Works on a slow connection · 4.1 MB",
    signin_title: "Sign in",
    signin_sub: "Use whichever one you have.",
    google: "Continue with Google",
    phone_btn: "Use my phone number",
    bene_title: "Request a benefit for someone who has died",
    bene_sub: "No account needed. You need their CSP-ID.",
    hr_title: "I am an HR officer",
    hr_sub: "Sign in with your MDA email",
    ussd_note: "No data? Dial *347*55# or message 0700 277 7836 on WhatsApp.",
    phone_title: "What is your phone number?",
    phone_sub: "It must be the number on your payroll record.",
    phone_label: "PHONE NUMBER",
    send_code: "Send me a code",
    otp_title: "Enter the 6 digits",
    otp_sub: "Sent by SMS to",
    resend: "Send again in",
    wrong_code: "That code is wrong or has expired. Two tries left.",
    voice_fallback: "No SMS after 2 minutes? Dial *347*55# to get it by call.",
    bio_title: "Use your fingerprint",
    bio_sub: "Faster than typing, and it never leaves this phone.",
    bio_on: "Turn on fingerprint",
    bio_later: "Not now",
    step: "STEP",
    e0_title: "Is this you?",
    e0_sub: "From your payroll record.",
    e0_wrong: "Something is wrong — tell HR",
    e1_title: "Choose your family benefit",
    e1_sub: "Taken from your salary each month.",
    e2_title: "Who should be paid?",
    e2_sub: "Name at least two people, so a benefit request is never held up.",
    add_person: "Add another person",
    done_title: "Your membership starts 1 October.",
    done_sub: "Your first ₦2,500 comes out of the September payslip. Nothing to pay today.",
    your_id: "YOUR CSP-ID",
    id_note: "Tell this number to your family. Anyone requesting a benefit for you will be asked for it.",
    go_home: "Go to my membership",
    greeting: "Good morning",
    if_you_die: "LIFE COVER FOR YOUR FAMILY",
    paid_to: "Paid to",
    accident_amount: "If an accident causes it",
    see_cover: "See my family benefit",
    report_accident: "Report an accident",
    report_sub: "Any hour. Works with no network.",
    make_claim: "Request a benefit",
    claim_sub: "Someone has died",
    claim_status: "Your benefit request is being checked",
    claim_status_sub: "First part of the family benefit, ₦250,000. Nothing needed from you.",
    attention: "NEEDS YOUR ATTENTION",
    confirm_benes: "Confirm who gets paid",
    confirm_benes_sub: "Last confirmed 14 months ago",
    offline_note: "No network. Showing what we saved at 08:12 — your membership is still active.",
    card_title: "My protection card",
    card_sub: "Saved on this phone. Opens with no network.",
    csp_id: "CSP-ID",
    in_force: "MEMBER SINCE",
    scan_note: "Any officer can scan this offline to confirm your membership is active.",
    save_phone: "Save to phone",
    share_hr: "Share with HR",
    device: "DEVICE",
    trusted: "Trusted",
    device_note: "If you lose this phone, call the line and we will untrust it in minutes.",
    cover_title: "Your family benefit",
    cover_sub: "Standard plan · ₦2,500 a month",
    disclaimer: "Illustrative benefits, subject to scheme rules and legal checks.",
    benes_title: "Who gets paid",
    benes_sub: "If these names are out of date, a benefit request can take months instead of days.",
    shares_title: "Shares must add up to 100%",
    confirm_correct: "Confirm these are correct",
    ask_again: "We will ask again in 12 months.",
    benes_total_ok: "Shares add to 100%.",
    benes_total_off: "Shares add to {total}% — they must add to 100%.",
    benes_unshared_one: "{name} is named but holds no share — give them a share above 0% or remove them before you save.",
    benes_unshared_many: "{names} are named but hold no share — give each a share above 0% or remove them before you save.",
    benes_zero_flag: "No share yet",
    benes_save: "Save this split",
    benes_saving: "Saving…",
    benes_undo: "Undo my changes",
    benes_saved: "Saved. This is the split we now hold.",
    benes_refused: "That was refused.",
    benes_remove: "Remove",
    benes_add_now: "Add to my beneficiaries",
    benes_share_of: "{name}'s share, in per cent",
    benes_name_label: "FULL NAME",
    benes_relation_label: "RELATION",
    benes_share_label: "SHARE (%)",
    benes_add_hint: "Their share comes out of the 100% — lower someone else's share to make room.",
    benes_missing_name: "Every person needs a name and a relation before you save.",
    acc_title: "Report an accident",
    saved_note: "Saved on this phone. It sends itself when you get network.",
    call_us: "Too hard? Call 0700 277 7836 and we will fill it in",
    docs_note: "Photograph each paper. Blurry is fine — a person reads them, not a machine.",
    funeral_first: "The first benefit payment comes first",
    funeral_first_sub: "₦250,000 within 2–5 working days, separately from the ₦5,000,000 family benefit.",
    claim_ref: "We have it. Your reference is",
    assessor_note: "A named benefit officer is allocated within one working day. You get an SMS even if you are offline.",
    funeral_benefit: "First benefit payment",
    now_title: "WHAT IS HAPPENING NOW",
    now_head: "A benefit officer is checking the papers",
    now_body: "A. Bello, Benefit Fund office. You do not need to do anything.",
    msg_assessor: "Message benefit officer",
    separate_title: "The ₦5,000,000 family benefit is separate",
    separate_sub: "Already open as CLM-2026-0085, targeting 10–20 working days.",
    audit_note: "Every stage is time-stamped and cannot be edited afterwards. Dial *347*55*84# to hear it.",
    paid_title: "What you have paid",
    paid_sub: "Straight from the payroll file. We cannot edit it.",
    across_months: "across 14 months",
    recent: "RECENT",
    deduction: "Payroll deduction",
    download: "Download statement (CSV)",
    fam_title: "Family benefit",
    fam_sub: "Optional and paid by you, on top of the employer plan.",
    add_family: "Add a family member",
    new_total: "New monthly total",
    new_total_sub: "₦2,500 a month for the standard plan, from October.",
    language: "LANGUAGE",
    bene_page_title: "Requesting a benefit for someone who has died",
    bene_page_sub: "You do not need an account or their phone. We check your name against the people they nominated.",
    their_id: "THEIR CSP-ID OR SERVICE NUMBER",
    your_number: "YOUR PHONE NUMBER",
    no_id_note: "No CSP-ID? Their HR officer can look it up. Call 0700 277 7836.",
    start_funeral: "Start the benefit request",
    funeral_target: "The first benefit payment targets 2–5 working days.",
    acc_q: ["Who was hurt?", "When did it happen?", "Where did it happen?", "Is anyone in hospital now?"],
    acc_o: [["Me", "My spouse", "My child"], ["Today", "Yesterday", "Earlier this week"], ["On the road", "At work", "At home", "Somewhere else"], ["Yes, right now", "Treated and discharged", "No hospital"]],
    acc_send: "Send report",
    cl_q: ["What has happened?", "Who are you requesting a benefit for?", "Send us four papers", "Check this is right", "Your benefit request is in"],
    cl_h: ["The papers are the same for every family.", "You can report for yourself or for a member who has died.", "Photograph each one. You can add the rest later.", "Once you send it, the stages are time-stamped and cannot be changed.", "Reference BEN-2026-0091"],
    cl_o: [["Someone has died"], ["Myself", "My spouse", "A member who has died"]],
    cl_cta: ["Next", "Next", "These are ready", "Send my benefit request", "Track this request"],
    sched: ["Life cover", "Accident cover", "Permanent disability", "Temporary disability", "Accident medical bills", "First benefit payment", "Children's education"],
    stages: ["You told us", "We received your papers", "We are checking them", "We say yes or no", "Money reaches your bank"],
    stage_when: ["Thu 27 August, 10:14", "Fri 28 August, 15:02", "Started Sat 29 August", "Expected around Wed 2 September", "GTBank ending 4471"],
    tabs: ["Home", "Benefit requests", "Card", "Family", "More"],
    rec_k: ["Name", "Grade", "Ministry", "Date of birth", "Monthly gross"],
    more_i: ["What I have paid", "Who gets paid", "My protection card", "Family benefit", "Switch to HR officer view", "Sign out"],
    docs_n: ["Death certificate", "Your ID card", "Your bank details", "Police report"],
    docs_s: ["Photographed", "Photographed", "GTBank ••4471", "Only if it was an accident"],
    docs_a: ["Retake", "Retake", "Change", "Add"],
    sum_k: ["Benefit request", "Member", "Beneficiary", "Papers", "Paid to"],
    fam_n: ["Spouse", "Daughter, 14", "Son, 9"],
    sp_title: "Who pays your salary?",
    sp_sub: "This decides how your ₦2,500 is collected — and what happens if that stops.",
    sp_o: ["A federal ministry or agency", "A state government", "A company, school or hospital", "Nobody — I pay myself"],
    sp_d: ["Paid through IPPIS", "Paid by a state payroll office", "Private employer payroll", "Self-employed, informal, or retired"],
    sp_note: "Whichever you pick, you can also pay by card. Nobody loses membership because a payroll office is slow.",
    vf_title: "Confirm who you are",
    vf_sub: "Two checks against your own records.",
    vf_k: ["NIN", "Bank account (BVN)", "Employment"],
    vf_v: ["Adaeze N. Okafor · 4 Nov 1987", "GTBank ••4471", "Federal Ministry of Education"],
    vf_s: ["Matched", "Matched", "Waiting for the payroll file"],
    vf_note: "Your employer confirms you in the monthly payroll file, not this second. Your membership starts the day your first ₦2,500 contribution is collected — the file only tells us who collected it.",
    vf_cta: "This is me",
    pay_title: "How you pay",
    pay_sub: "₦2,500 a month, taken from your salary before it reaches you.",
    pay_primary: "MAIN WAY",
    pay_p_head: "Salary deduction",
    pay_p_body: "Taken before your salary reaches your bank.",
    pay_if_title: "If the deduction does not come",
    pay_if_body: "We wait 7 days for the payroll file. If nothing arrives, membership continues for 60 days of grace, and we warn you three times before it ends.",
    pay_grace: ["file due", "7-day wait", "60-day grace"],
    pay_move_title: "If you transfer, retire or leave",
    pay_move_body: "Your membership moves with you. If your new MDA runs the scheme, you go onto its schedule with the same CSP-ID and the same start date.",
    pay_next: "Next collection",
    src: ["Payroll", "Waiting"],
    ct_src_pending: "NOT YET IN THE FILE",
    ct_note: "A month only turns green when the payroll office returns its remittance file. Until then it stays grey — we will not tell you that you are paid when we do not know yet.",
    ct_legend: ["Confirmed", "Waiting for the file"],
    home_pay_head: "August deduction has not arrived",
    home_pay_sub: "The payroll file has not arrived yet. Your membership continues.",
    home_pay_ok: "Next ₦2,500 on 28 September",
    more_pay: "How I pay",
  },
  ha: {
    tagline: "Kariya gare ka da iyalinka, ana biya daga albashinka.",
    continue: "Ci gaba",
    back: "Koma baya",
    or: "KO",
    and: "da",
    size_note: "Yana aiki da hanyar sadarwa mai rauni · 4.1 MB",
    signin_title: "Shiga",
    signin_sub: "Yi amfani da duk wanda kake da shi.",
    google: "Ci gaba da Google",
    phone_btn: "Yi amfani da lambar wayata",
    bene_title: "Nemi biya ga wanda ya rasu",
    bene_sub: "Ba a bukatar asusu. Kana bukatar CSP-ID nasu.",
    hr_title: "Ni jami'in HR ne",
    hr_sub: "Shiga da imel na MDA",
    ussd_note: "Babu data? Buga *347*55# ko aika saƙo zuwa 0700 277 7836 a WhatsApp.",
    phone_title: "Menene lambar wayarka?",
    phone_sub: "Dole ta zama lambar da ke rikodin albashinka.",
    phone_label: "LAMBAR WAYA",
    send_code: "Aiko min da lamba",
    otp_title: "Shigar da lambobi 6",
    otp_sub: "An aika ta SMS zuwa",
    resend: "Sake aikawa cikin",
    wrong_code: "Lambar ba daidai ba ce ko ta ƙare. Sauran gwaji biyu.",
    voice_fallback: "Babu SMS bayan minti 2? Buga *347*55# don karɓa ta kira.",
    bio_title: "Yi amfani da yatsanka",
    bio_sub: "Ya fi rubutu sauri, kuma ba ya barin wannan wayar.",
    bio_on: "Kunna yatsa",
    bio_later: "Ba yanzu ba",
    step: "MATAKI",
    e0_title: "Kai ne wannan?",
    e0_sub: "Daga rikodin albashinka.",
    e0_wrong: "Wani abu ba daidai ba — gaya wa HR",
    e1_title: "Zaɓi amfanin iyalinka",
    e1_sub: "Ana cirewa daga albashinka kowane wata.",
    e2_title: "Wa za a biya?",
    e2_sub: "Sanya sunayen mutane biyu aƙalla, don kada a jinkirta biya.",
    add_person: "Ƙara wani mutum",
    done_title: "Zama membanka ya fara 1 ga Oktoba.",
    done_sub: "₦2,500 na farko zai fito daga albashin Satumba. Babu abin da za a biya yau.",
    your_id: "CSP-ID NAKA",
    id_note: "Gaya wa iyalinka wannan lambar. Za a tambayi duk wanda zai nemi biya a madadinka.",
    go_home: "Je zuwa membana",
    greeting: "Barka da safe",
    if_you_die: "INSHORAR RAYUWA GA IYALINKA",
    paid_to: "Ana biya ga",
    accident_amount: "Idan haɗari ya haddasa shi",
    see_cover: "Duba amfanin iyalina",
    report_accident: "Bayar da rahoton haɗari",
    report_sub: "Kowane lokaci. Yana aiki ba tare da sadarwa ba.",
    make_claim: "Nemi biya",
    claim_sub: "Wani ya mutu",
    claim_status: "Ana duba buƙatarka",
    claim_status_sub: "Kashi na farko na amfanin iyali, ₦250,000. Ba a bukatar komai daga gare ka.",
    attention: "YANA BUKATAR HANKALINKA",
    confirm_benes: "Tabbatar da wanda za a biya",
    confirm_benes_sub: "An tabbatar da shi watanni 14 da suka wuce",
    offline_note: "Babu sadarwa. Ana nuna abin da muka ajiye a 08:12 — zama membanka na nan da aiki.",
    card_title: "Katin kariyata",
    card_sub: "An ajiye a wannan wayar. Yana buɗewa ba tare da sadarwa ba.",
    csp_id: "CSP-ID",
    in_force: "MEMBA DAGA",
    scan_note: "Kowane jami'i zai iya duba wannan ba tare da sadarwa ba don tabbatar da zama membanka.",
    save_phone: "Ajiye a waya",
    share_hr: "Raba da HR",
    device: "NA'URA",
    trusted: "An amince",
    device_note: "Idan ka rasa wannan wayar, kira layin za mu cire amincewa cikin mintuna.",
    cover_title: "Amfanin iyalinka",
    cover_sub: "Tsarin Standard · ₦2,500 kowane wata",
    disclaimer: "Amfanoni na misali ne, suna ƙarƙashin ƙa'idodin shirin da doka.",
    benes_title: "Wanda za a biya",
    benes_sub: "Idan sunayen sun tsufa, biya na iya ɗaukar watanni maimakon kwanaki.",
    shares_title: "Rabon dole ya kai 100%",
    confirm_correct: "Tabbatar da waɗannan daidai ne",
    ask_again: "Za mu sake tambaya cikin watanni 12.",
    benes_total_ok: "Rabon ya kai 100%.",
    benes_total_off: "Rabon ya kai {total}% — dole ya kai 100%.",
    benes_unshared_one: "{name} yana cikin jerin amma ba shi da rabo — ba shi rabo sama da 0% ko cire shi kafin ka ajiye.",
    benes_unshared_many: "{names} suna cikin jerin amma ba su da rabo — ba kowannensu rabo sama da 0% ko cire su kafin ka ajiye.",
    benes_zero_flag: "Babu rabo tukuna",
    benes_save: "Ajiye wannan rabon",
    benes_saving: "Ana ajiyewa…",
    benes_undo: "Soke canje-canjen da na yi",
    benes_saved: "An ajiye. Wannan shi ne rabon da muke riƙe da shi yanzu.",
    benes_refused: "An ƙi wannan.",
    benes_remove: "Cire",
    benes_add_now: "Ƙara zuwa ga waɗanda za a biya",
    benes_share_of: "Rabon {name}, cikin kashi ɗari",
    benes_name_label: "CIKAKKEN SUNA",
    benes_relation_label: "DANGANTKA",
    benes_share_label: "RABO (%)",
    benes_add_hint: "Rabonsu yana fitowa daga 100% — rage rabon wani don samun wuri.",
    benes_missing_name: "Kowane mutum yana buƙatar suna da dangantaka kafin ka ajiye.",
    acc_title: "Bayar da rahoton haɗari",
    saved_note: "An ajiye a wannan wayar. Zai aika kansa idan ka sami sadarwa.",
    call_us: "Ya yi wuya? Kira 0700 277 7836 mu cika muku",
    docs_note: "Ɗauki hoton kowace takarda. Ko bai fito sosai ba — mutum ne ke karantawa.",
    funeral_first: "Kuɗin amfanin iyali na farko",
    funeral_first_sub: "₦250,000 cikin kwanaki 2–5 na aiki, dabam da amfanin iyali na ₦5,000,000.",
    claim_ref: "Mun karɓa. Lambar ka ita ce",
    assessor_note: "Za a ba da jami'in shirin cikin ranar aiki ɗaya. Za ka sami SMS ko babu sadarwa.",
    funeral_benefit: "Biyan amfanin iyali na farko",
    now_title: "ABIN DA KE FARUWA YANZU",
    now_head: "Jami'in shirin yana duba takardun",
    now_body: "A. Bello, ofishin Asusun Fa'ida. Ba sai ka yi komai ba.",
    msg_assessor: "Aika saƙo",
    separate_title: "Amfanin iyali na ₦5,000,000 dabam ne",
    separate_sub: "Ta riga a buɗe a matsayin CLM-2026-0085, kwanaki 10–20 na aiki.",
    audit_note: "Kowane mataki na da lokaci kuma ba za a iya canza shi ba. Buga *347*55*84#.",
    paid_title: "Abin da ka biya",
    paid_sub: "Kai tsaye daga fayil ɗin albashi. Ba za mu iya canza shi ba.",
    across_months: "cikin watanni 14",
    recent: "NA KWANAN NAN",
    deduction: "Cirewar albashi",
    download: "Sauke bayani (CSV)",
    fam_title: "Amfanin iyali",
    fam_sub: "Na zaɓi ne kuma kai ke biya, bayan tsarin ma'aikata.",
    add_family: "Ƙara memba na iyali",
    new_total: "Sabon jimillar wata",
    new_total_sub: "₦2,500 a wata don tsarin ma'aikata, daga Oktoba.",
    language: "HARSHE",
    bene_page_title: "Neman biya ga wanda ya rasu",
    bene_page_sub: "Ba sai ka na da asusu ko wayarsu ba. Za mu duba sunanka a cikin waɗanda suka zaɓa.",
    their_id: "CSP-ID NASU KO LAMBAR AIKI",
    your_number: "LAMBAR WAYARKA",
    no_id_note: "Babu CSP-ID? Jami'in HR nasu zai iya nema. Kira 0700 277 7836.",
    start_funeral: "Fara buƙatar amfanin iyali",
    funeral_target: "Biyan amfanin iyali na farko na kwanaki 2–5 na aiki.",
    acc_q: ["Wa ya ji rauni?", "Yaushe ya faru?", "A ina ya faru?", "Akwai wanda ke asibiti yanzu?"],
    acc_o: [["Ni", "Matata/mijina", "Ɗana"], ["Yau", "Jiya", "Farkon wannan makon"], ["A kan hanya", "A wurin aiki", "A gida", "Wani wuri"], ["Eh, yanzu", "An yi masa magani an sallame", "Babu asibiti"]],
    acc_send: "Aika rahoto",
    cl_q: ["Me ya faru?", "Wa kake nema wa biya?", "Aiko mana takardu huɗu", "Duba ko daidai ne", "An karɓi buƙatarka"],
    cl_h: ["Takardun iri ɗaya ne ga kowane iyali.", "Zaka iya bayar da rahoto wa kanka ko wa memba da ya rasu.", "Ɗauki hoton kowanne. Sauran za ka iya ƙarawa daga baya.", "Idan ka aika, matakan za su sami lokaci kuma ba za a canza ba.", "Lamba BEN-2026-0091"],
    cl_o: [["Wani ya mutu"], ["Ni kaina", "Matata/mijina", "Memba da ya rasu"]],
    cl_cta: ["Na gaba", "Na gaba", "Sun shirya", "Aika buƙatata", "Bi diddigin wannan"],
    sched: ["Inshorar rayuwa", "Inshorar haɗari", "Nakasa ta dindindin", "Nakasa ta ɗan lokaci", "Kuɗin asibiti na haɗari", "Biyan amfanin iyali na farko", "Ilimin yara"],
    stages: ["Ka gaya mana", "Mun karɓi takardunka", "Muna duba su", "Za mu ce eh ko a'a", "Kuɗi ya isa bankinka"],
    stage_when: ["Alh 27 Agusta, 10:14", "Jum 28 Agusta, 15:02", "An fara Asa 29 Agusta", "Ana sa ran kusan Lar 2 Satumba", "GTBank mai ƙarewa 4471"],
    tabs: ["Gida", "Buƙatu", "Kati", "Iyali", "Ƙari"],
    rec_k: ["Suna", "Matsayi", "Ma'aikata", "Ranar haihuwa", "Albashin wata"],
    more_i: ["Abin da na biya", "Wanda za a biya", "Katin kariyata", "Amfanin iyali", "Koma zuwa HR", "Fita"],
    docs_n: ["Takardar mutuwa", "Katin shaidarka", "Bayanin bankinka", "Rahoton 'yan sanda"],
    docs_s: ["An ɗauki hoto", "An ɗauki hoto", "GTBank ••4471", "Sai idan haɗari ne"],
    docs_a: ["Sake", "Sake", "Canza", "Ƙara"],
    sum_k: ["Buƙata", "Memba", "Mai amfana", "Takardu", "An biya ga"],
    fam_n: ["Mata/miji", "Diya, 14", "Ɗa, 9"],
    sp_title: "Wa ke biyan albashinka?",
    sp_sub: "Wannan zai tabbatar da yadda za a karɓi ₦2,500 naka — da abin da zai faru idan ya tsaya.",
    sp_o: ["Ma'aikata ko hukuma ta tarayya", "Gwamnatin jiha", "Kamfani, makaranta ko asibiti", "Babu kowa — ni kaina nake biya"],
    sp_d: ["Ana biya ta IPPIS", "Ana biya ta ofishin albashi na jiha", "Albashin kamfani mai zaman kansa", "Mai sana'ar kansa, ko mai hutu"],
    sp_note: "Duk wanda ka zaɓa, za ka iya biya da kati kuma. Ba wanda zai rasa zama memba saboda jinkirin ofishin albashi.",
    vf_title: "Tabbatar da kanka",
    vf_sub: "Dubawa biyu a kan rikodin naka.",
    vf_k: ["NIN", "Asusun banki (BVN)", "Aikinka"],
    vf_v: ["Adaeze N. Okafor · 4 Nuw 1987", "GTBank ••4471", "Ma'aikatar Ilimi ta Tarayya"],
    vf_s: ["Ya yi daidai", "Ya yi daidai", "Ana jiran fayil ɗin albashi"],
    vf_note: "Ma'aikatanka na tabbatar da kai a fayil ɗin albashi na wata, ba yanzu ba. Zama membanka na farawa ranar da aka karɓi gudummawar ₦2,500 na farko — fayil ɗin kawai ke gaya mana wa ya karɓa.",
    vf_cta: "Ni ne wannan",
    pay_title: "Yadda kake biya",
    pay_sub: "₦2,500 a month, taken from your salary before it reaches you.",
    pay_primary: "BABBAR HANYA",
    pay_p_head: "Cirewa daga albashi",
    pay_p_body: "Ana cirewa kafin albashi ya isa bankinka.",
    pay_if_title: "Idan cirewa bai zo ba",
    pay_if_body: "We wait 7 days for the payroll file. If nothing arrives, membership continues for 60 days of grace, and we warn you three times before it ends.",
    pay_grace: ["ranar fayil", "jira kwana 7", "kwana 60 na jinkiri"],
    pay_move_title: "Idan ka koma, ka yi hutu ko ka bar aiki",
    pay_move_body: "Your membership moves with you. If your new MDA runs the scheme, you go onto its schedule with the same CSP-ID and the same start date.",
    pay_next: "Karɓa na gaba",
    src: ["Albashi", "Ana jira"],
    ct_src_pending: "BAI SHIGA FAYIL BA",
    ct_note: "Wata na koma kore sai ofishin albashi ya dawo da fayil ɗin. Kafin nan yana zama toka — ba za mu ce ka biya idan ba mu sani ba.",
    ct_legend: ["An tabbatar", "Ana jiran fayil"],
    home_pay_head: "Cirewar Agusta bai zo ba",
    home_pay_sub: "The payroll file has not arrived yet. Your membership continues.",
    home_pay_ok: "₦2,500 na gaba 28 ga Satumba",
    more_pay: "Yadda nake biya",
  },
  yo: {
    tagline: "Ààbò fún ìwọ àti ẹbí rẹ, tí a ń san láti inú owó oṣù rẹ.",
    continue: "Tẹ̀síwájú",
    back: "Padà",
    or: "TÀBÍ",
    and: "àti",
    size_note: "Ó ń ṣiṣẹ́ lórí ìsopọ̀ tí ó lọ́ra · 4.1 MB",
    signin_title: "Wọlé",
    signin_sub: "Lo èyíkéyìí tí o ní.",
    google: "Tẹ̀síwájú pẹ̀lú Google",
    phone_btn: "Lo nọ́mbà fóònù mi",
    bene_title: "Bèèrè owó fún ẹni tí ó kú",
    bene_sub: "A kò nílò àkántì. O nílò CSP-ID wọn.",
    hr_title: "Òṣìṣẹ́ HR ni mí",
    hr_sub: "Wọlé pẹ̀lú ímeèlì MDA rẹ",
    ussd_note: "Kò sí dátà? Pe *347*55# tàbí fi ìránṣẹ́ sí 0700 277 7836 lórí WhatsApp.",
    phone_title: "Kí ni nọ́mbà fóònù rẹ?",
    phone_sub: "Ó gbọ́dọ̀ jẹ́ nọ́mbà tí ó wà nínú ìwé owó oṣù rẹ.",
    phone_label: "NỌ́MBÀ FÓÒNÙ",
    send_code: "Fi kóòdù ránṣẹ́ sí mi",
    otp_title: "Tẹ nọ́mbà mẹ́fà náà",
    otp_sub: "A fi SMS ránṣẹ́ sí",
    resend: "Fi ránṣẹ́ lẹ́ẹ̀kan sí i ní",
    wrong_code: "Kóòdù náà kò tọ̀nà tàbí ó ti pé. Ìgbà méjì ló kù.",
    voice_fallback: "Kò sí SMS lẹ́yìn ìṣẹ́jú 2? Pe *347*55# láti gbà á nípasẹ̀ ìpè.",
    bio_title: "Lo àmì ìka rẹ",
    bio_sub: "Ó yára ju kíkọ, kò sì ní kúrò nínú fóònù yìí.",
    bio_on: "Tan àmì ìka",
    bio_later: "Kì í ṣe nísinsìnyí",
    step: "ÌGBÉSẸ̀",
    e0_title: "Ìwọ ni èyí?",
    e0_sub: "Láti inú ìwé owó oṣù rẹ.",
    e0_wrong: "Ohun kan kò tọ̀nà — sọ fún HR",
    e1_title: "Yan àǹfààní ìdílé rẹ",
    e1_sub: "A ó yọ ọ́ láti inú owó oṣù rẹ lóṣooṣù.",
    e2_title: "Ta ni ó yẹ kí a san fún?",
    e2_sub: "Dárúkọ ènìyàn méjì ó kéré tán, kí ìsanwó má bàa dúró.",
    add_person: "Fi ẹnìkejì kún un",
    done_title: "Ìjọ rẹ bẹ̀rẹ̀ láti ọjọ́ 1 Oṣù Kẹwàá.",
    done_sub: "₦2,500 àkọ́kọ́ rẹ yóò jáde láti owó oṣù Septẹ́mbà. Kò sí ohun tí a ó san lónìí.",
    your_id: "CSP-ID RẸ",
    id_note: "Sọ nọ́mbà yìí fún ẹbí rẹ. A ó bèèrè rẹ̀ lọ́wọ́ ẹnikẹ́ni tí yóò bèèrè owó fún ọ.",
    go_home: "Lọ sí ìjọ mi",
    greeting: "Ẹ káàárọ̀",
    if_you_die: "ÌBÒJÚ ÌGBÉSÍ AYÉ FÚN ẸBÍ RẸ",
    paid_to: "A ó san fún",
    accident_amount: "Tí jàǹbá bá fà á",
    see_cover: "Wo àǹfààní ìdílé mi",
    report_accident: "Ròyìn jàǹbá",
    report_sub: "Nígbà yòówù. Ó ń ṣiṣẹ́ láìsí nẹ́tíwọ̀kì.",
    make_claim: "Bèèrè owó",
    claim_sub: "Ẹnìkan kú",
    claim_status: "À ń ṣàyẹ̀wò ìbéèrè rẹ",
    claim_status_sub: "Apá àkọ́kọ́ àǹfààní ìdílé, ₦250,000. A kò nílò ohunkóhun lọ́wọ́ rẹ.",
    attention: "Ó NÍLÒ ÀFOJÚSÙN RẸ",
    confirm_benes: "Jẹ́rìí ẹni tí a ó san fún",
    confirm_benes_sub: "A jẹ́rìí rẹ̀ ní oṣù 14 sẹ́yìn",
    offline_note: "Kò sí nẹ́tíwọ̀kì. À ń fi ohun tí a fi pamọ́ ní 08:12 hàn — ìjọ rẹ wà.",
    card_title: "Káàdì ààbò mi",
    card_sub: "A fi pamọ́ sí fóònù yìí. Ó ṣí láìsí nẹ́tíwọ̀kì.",
    csp_id: "CSP-ID",
    in_force: "ỌMỌ ẸGBẸ́ LÁTI",
    scan_note: "Òṣìṣẹ́ yòówù lè ṣàyẹ̀wò èyí láìsí nẹ́tíwọ̀kì láti jẹ́rìí ìjọ rẹ.",
    save_phone: "Fi pamọ́ sí fóònù",
    share_hr: "Pín pẹ̀lú HR",
    device: "ẸRỌ",
    trusted: "A gbà á gbọ́",
    device_note: "Tí o bá sọ fóònù yìí nù, pe wa, a ó yọ ìgbẹ́kẹ̀lé kúrò ní ìṣẹ́jú.",
    cover_title: "Àǹfààní ìdílé rẹ",
    cover_sub: "Ìlànà Standard · ₦2,500 lóṣooṣù",
    disclaimer: "Àwọn àǹfààní àpèjúwe, wọ́n wà lábẹ́ òfin ẹgbẹ́ àti ìjẹ́rìísí òfin.",
    benes_title: "Ẹni tí a ó san fún",
    benes_sub: "Tí orúkọ wọ̀nyí ti pé, ìsanwó lè gba oṣù dípò ọjọ́.",
    shares_title: "Ìpín gbọ́dọ̀ jẹ́ 100%",
    confirm_correct: "Jẹ́rìí pé àwọn wọ̀nyí tọ̀nà",
    ask_again: "A ó bèèrè lẹ́ẹ̀kan sí i ní oṣù 12.",
    benes_total_ok: "Ìpín náà jẹ́ 100%.",
    benes_total_off: "Ìpín náà jẹ́ {total}% — ó gbọ́dọ̀ jẹ́ 100%.",
    benes_unshared_one: "{name} wà lórúkọ ṣùgbọ́n kò ní ìpín — fún un ní ìpín tó ju 0% lọ tàbí yọ ọ́ kúrò kí o tó fi pamọ́.",
    benes_unshared_many: "{names} wà lórúkọ ṣùgbọ́n wọn kò ní ìpín — fún ẹnikọ̀ọ̀kan ní ìpín tó ju 0% lọ tàbí yọ wọn kúrò kí o tó fi pamọ́.",
    benes_zero_flag: "Kò ní ìpín síbẹ̀",
    benes_save: "Fi ìpín yìí pamọ́",
    benes_saving: "N fi pamọ́…",
    benes_undo: "Padà àwọn àyípadà mi",
    benes_saved: "A ti fi pamọ́. Èyí ni ìpín tí a ní báyìí.",
    benes_refused: "Wọn kọ̀ ọ́.",
    benes_remove: "Yọ kúrò",
    benes_add_now: "Fi kún àwọn tí a ó san fún",
    benes_share_of: "Ìpín {name}, ní ọgọ́rùn-ún",
    benes_name_label: "ORÚKỌ KÍKÚN",
    benes_relation_label: "ÌBÁTAN",
    benes_share_label: "ÌPÍN (%)",
    benes_add_hint: "Ìpín wọn ń jáde láti inú 100% — dín ìpín ẹlòmíràn kù láti ṣe ààyè.",
    benes_missing_name: "Ẹnikọ̀ọ̀kan nílò orúkọ àti ìbátan kí o tó fi pamọ́.",
    acc_title: "Ròyìn jàǹbá",
    saved_note: "A fi pamọ́ sí fóònù yìí. Yóò fi ránṣẹ́ fúnra rẹ̀ nígbà tí nẹ́tíwọ̀kì dé.",
    call_us: "Ó ṣòro? Pe 0700 277 7836, a ó kún un fún ọ",
    docs_note: "Ya fọ́tò ìwé kọ̀ọ̀kan. Tí kò bá mọ́ tónítóní kò burú — ènìyàn ni ó ń kà á.",
    funeral_first: "Owó àǹfààní ìdílé àkọ́kọ́ ni ó kọ́kọ́ dé",
    funeral_first_sub: "₦250,000 láàárín ọjọ́ iṣẹ́ 2–5, ní ìyàtọ̀ sí àǹfààní ìdílé ₦5,000,000.",
    claim_ref: "A ti gbà á. Nọ́mbà rẹ ni",
    assessor_note: "A ó yan òṣìṣẹ́ àǹfààní láàárín ọjọ́ iṣẹ́ kan. Wàá gba SMS bí o tilẹ̀ kò sí lórí ayélujára.",
    funeral_benefit: "Ìsanwó àǹfààní ìdílé àkọ́kọ́",
    now_title: "OHUN TÍ Ń ṢẸLẸ̀ NÍSINSÌNYÍ",
    now_head: "Òṣìṣẹ́ àǹfààní ń ṣàyẹ̀wò àwọn ìwé",
    now_body: "A. Bello, ọ́fíìsì Àsùnwọ̀n Àǹfààní. O kò nílò láti ṣe ohunkóhun.",
    msg_assessor: "Fi ìránṣẹ́ sí òṣìṣẹ́ àǹfààní",
    separate_title: "Àǹfààní ìdílé ₦5,000,000 yàtọ̀",
    separate_sub: "Ó ti ṣí bí CLM-2026-0085, ọjọ́ iṣẹ́ 10–20.",
    audit_note: "Ìgbésẹ̀ kọ̀ọ̀kan ní àkókò, a kò lè yí i padà. Pe *347*55*84#.",
    paid_title: "Ohun tí o ti san",
    paid_sub: "Tààrà láti inú fáìlì owó oṣù. A kò lè yí i padà.",
    across_months: "ní oṣù 14",
    recent: "TÍ Ó ṢẸ̀ṢẸ̀ ṢẸLẸ̀",
    deduction: "Ìyọkúrò owó oṣù",
    download: "Gba ìwé ìjábọ̀ (CSV)",
    fam_title: "Àǹfààní ìdílé",
    fam_sub: "Ó jẹ́ àṣàyàn, ìwọ ni ó ń san, lórí ìlànà iléeṣẹ́.",
    add_family: "Fi ẹbí kún un",
    new_total: "Àpapọ̀ oṣù tuntun",
    new_total_sub: "₦2,500 ìlànà iléeṣẹ́ fún oṣù kan, láti Oṣù Kẹwàá.",
    language: "ÈDÈ",
    bene_page_title: "Bíbèèrè owó fún ẹni tí ó kú",
    bene_page_sub: "O kò nílò àkántì tàbí fóònù wọn. A ó ṣàyẹ̀wò orúkọ rẹ nínú àwọn tí wọ́n dárúkọ.",
    their_id: "CSP-ID WỌN TÀBÍ NỌ́MBÀ IṢẸ́",
    your_number: "NỌ́MBÀ FÓÒNÙ RẸ",
    no_id_note: "Kò sí CSP-ID? Òṣìṣẹ́ HR wọn lè wá a. Pe 0700 277 7836.",
    start_funeral: "Bẹ̀rẹ̀ ìbéèrè àǹfààní ìdílé",
    funeral_target: "Ìsanwó àǹfààní ìdílé àkọ́kọ́ ní ọjọ́ iṣẹ́ 2–5.",
    acc_q: ["Ta ni ó fara pa?", "Nígbà wo ni ó ṣẹlẹ̀?", "Níbo ni ó ṣẹlẹ̀?", "Ẹnìkan wà ní ilé ìwòsàn nísinsìnyí?"],
    acc_o: [["Èmi", "Ọkọ/aya mi", "Ọmọ mi"], ["Lónìí", "Àná", "Ní ìbẹ̀rẹ̀ ọ̀sẹ̀ yìí"], ["Ní ojú ọ̀nà", "Ní ibi iṣẹ́", "Ní ilé", "Ibòmíràn"], ["Bẹ́ẹ̀ ni, nísinsìnyí", "A tọ́jú rẹ̀ a jọ̀wọ́ lọ", "Kò sí ilé ìwòsàn"]],
    acc_send: "Fi ìròyìn ránṣẹ́",
    cl_q: ["Kí ni ó ṣẹlẹ̀?", "Ta ni o ń bèèrè fún?", "Fi ìwé mẹ́rin ránṣẹ́", "Ṣàyẹ̀wò pé ó tọ̀nà", "A ti gba ìbéèrè rẹ"],
    cl_h: ["Àwọn ìwé náà kan náà ni fún gbogbo ẹbí.", "O lè sọ fún ara rẹ tàbí fún ọmọ ẹgbẹ́ tí ó kú.", "Ya fọ́tò ọ̀kọ̀ọ̀kan. Àwọn tí ó kù lè wá lẹ́yìn.", "Tí o bá fi ránṣẹ́, àwọn ìgbésẹ̀ ní àkókò, a kò lè yí wọn padà.", "Nọ́mbà BEN-2026-0091"],
    cl_o: [["Ẹnìkan kú"], ["Èmi fúnra mi", "Ọkọ/aya mi", "Ọmọ ẹgbẹ́ tí ó kú"]],
    cl_cta: ["Tókàn", "Tókàn", "Wọ́n ti ṣetán", "Fi ìbéèrè mi ránṣẹ́", "Tọ́ èyí"],
    sched: ["Ìbòjú ìgbésí ayé", "Ìbòjú jàǹbá", "Àbùkù pípẹ́", "Àbùkù ìgbà díẹ̀", "Owó ilé ìwòsàn jàǹbá", "Ìsanwó àǹfààní ìdílé àkọ́kọ́", "Ẹ̀kọ́ àwọn ọmọ"],
    stages: ["O sọ fún wa", "A gba ìwé rẹ", "À ń ṣàyẹ̀wò wọn", "A ó sọ bẹ́ẹ̀ ni tàbí bẹ́ẹ̀ kọ́", "Owó dé báǹkì rẹ"],
    stage_when: ["Ọjọ́bọ̀ 27 Ògùn, 10:14", "Ẹtì 28 Ògùn, 15:02", "Bẹ̀rẹ̀ Àbámẹ́ta 29 Ògùn", "Ní ọ̀sẹ̀ 2 Septẹ́mbà", "GTBank 4471"],
    tabs: ["Ilé", "Ìbéèrè", "Káàdì", "Ẹbí", "Òmíràn"],
    rec_k: ["Orúkọ", "Ìpò", "Iléeṣẹ́", "Ọjọ́ ìbí", "Owó oṣù"],
    more_i: ["Ohun tí mo ti san", "Ẹni tí a ó san fún", "Káàdì ààbò mi", "Àǹfààní ìdílé", "Lọ sí HR", "Jáde"],
    docs_n: ["Ìwé ikú", "Káàdì ìdánimọ̀ rẹ", "Àlàyé báǹkì rẹ", "Ìròyìn ọlọ́pàá"],
    docs_s: ["A ya fọ́tò", "A ya fọ́tò", "GTBank ••4471", "Kìkì tí ó bá jẹ́ jàǹbá"],
    docs_a: ["Tún ya", "Tún ya", "Yí padà", "Fi kún"],
    sum_k: ["Ìbéèrè", "Ọmọ ẹgbẹ́", "Aláǹfààní", "Ìwé", "A san fún"],
    fam_n: ["Ọkọ/aya", "Ọmọbìnrin, 14", "Ọmọkùnrin, 9"],
    sp_title: "Ta ni ó ń san owó oṣù rẹ?",
    sp_sub: "Èyí ni ó pinnu bí a ó ṣe gba ₦2,500 rẹ — àti ohun tí ó máa ṣẹlẹ̀ tí ó bá dúró.",
    sp_o: ["Iléeṣẹ́ ìjọba àpapọ̀", "Ìjọba ìpínlẹ̀", "Ilé iṣẹ́, ilé ẹ̀kọ́ tàbí ilé ìwòsàn", "Kò sí ẹnìkan — èmi ni mo ń san"],
    sp_d: ["A ń san nípasẹ̀ IPPIS", "Ọ́fíìsì owó oṣù ìpínlẹ̀", "Owó oṣù iléeṣẹ́ àdáni", "Iṣẹ́ ara ẹni, tàbí ẹni tí ó ti fẹ̀yìntì"],
    sp_note: "Èyíkéyìí tí o yàn, o lè san pẹ̀lú káàdì pẹ̀lú. Kò sí ẹni tí yóò pàdánù ìjọ rẹ̀ nítorí pé ọ́fíìsì owó oṣù lọ́ra.",
    vf_title: "Jẹ́rìí ẹni tí o jẹ́",
    vf_sub: "Àyẹ̀wò méjì lórí ìwé rẹ.",
    vf_k: ["NIN", "Àkántì báǹkì (BVN)", "Iṣẹ́ rẹ"],
    vf_v: ["Adaeze N. Okafor · 4 Nfẹ́ 1987", "GTBank ••4471", "Iléeṣẹ́ Ẹ̀kọ́ Àpapọ̀"],
    vf_s: ["Ó bára mu", "Ó bára mu", "À ń dúró de fáìlì owó oṣù"],
    vf_note: "Iléeṣẹ́ rẹ jẹ́rìí rẹ nínú fáìlì owó oṣù lóṣooṣù, kì í ṣe ní ìṣẹ́jú yìí. Ìjọ rẹ bẹ̀rẹ̀ ọjọ́ tí a gba owó ìrànlọ́wọ́ ₦2,500 àkọ́kọ́ rẹ — fáìlì náà kàn sọ fún wa ẹni tí ó gbà á.",
    vf_cta: "Èmi ni",
    pay_title: "Bí o ṣe ń san",
    pay_sub: "₦2,500 a month, taken from your salary before it reaches you.",
    pay_primary: "ỌNÀ ÀKỌ́KỌ́",
    pay_p_head: "Ìyọkúrò owó oṣù",
    pay_p_body: "A yọ ọ́ kí owó oṣù dé báǹkì rẹ.",
    pay_if_title: "Tí ìyọkúrò kò bá dé",
    pay_if_body: "We wait 7 days for the payroll file. If nothing arrives, membership continues for 60 days of grace, and we warn you three times before it ends.",
    pay_grace: ["ọjọ́ fáìlì", "ìdúró ọjọ́ 7", "ìdáwọ́dúró ọjọ́ 60"],
    pay_move_title: "Tí o bá ṣí, fẹ̀yìntì tàbí kúrò",
    pay_move_body: "Your membership moves with you. If your new MDA runs the scheme, you go onto its schedule with the same CSP-ID and the same start date.",
    pay_next: "Ìgbà tókàn",
    src: ["Owó oṣù", "À ń dúró"],
    ct_src_pending: "KÒ TÍÌ WÀ NÍNÚ FÁÌLÌ",
    ct_note: "Oṣù kan di àwọ̀ ewé kìkì tí ọ́fíìsì owó oṣù dá fáìlì rẹ̀ padà. Kí ó tó dé, ó wà ní eérú — a kò ní sọ pé o ti san tí a kò bá mọ̀.",
    ct_legend: ["A jẹ́rìí", "À ń dúró de fáìlì"],
    home_pay_head: "Ìyọkúrò Ògùn kò dé",
    home_pay_sub: "The payroll file has not arrived yet. Your membership continues.",
    home_pay_ok: "₦2,500 tókàn ní 28 Septẹ́mbà",
    more_pay: "Bí mo ṣe ń san",
  },
  ig: {
    tagline: "Nchebe maka gị na ezinụlọ gị, a na-akwụ site n'ụgwọ ọnwa gị.",
    continue: "Gaa n'ihu",
    back: "Laghachi",
    or: "MAỌBỤ",
    and: "na",
    size_note: "Ọ na-arụ ọrụ na njikọ dị nwayọọ · 4.1 MB",
    signin_title: "Banye",
    signin_sub: "Jiri nke ọ bụla i nwere.",
    google: "Jiri Google gaa n'ihu",
    phone_btn: "Jiri nọmba ekwentị m",
    bene_title: "Rịọ ego maka onye nwụrụ anwụ",
    bene_sub: "Akaụntụ adịghị mkpa. Ị chọrọ CSP-ID ha.",
    hr_title: "Abụ m onye ọrụ HR",
    hr_sub: "Jiri email MDA gị banye",
    ussd_note: "Enweghị data? Kpọọ *347*55# ma ọ bụ zigaara 0700 277 7836 na WhatsApp.",
    phone_title: "Gịnị bụ nọmba ekwentị gị?",
    phone_sub: "Ọ ga-abụrịrị nọmba dị na ndekọ ụgwọ ọnwa gị.",
    phone_label: "NỌMBA EKWENTỊ",
    send_code: "Zitere m koodu",
    otp_title: "Tinye ọnụọgụ isii",
    otp_sub: "Ezitere site na SMS na",
    resend: "Zipụ ọzọ na",
    wrong_code: "Koodu ahụ ezighi ezi ma ọ bụ agwụla ya. Ugboro abụọ fọdụrụ.",
    voice_fallback: "Enweghị SMS mgbe nkeji abụọ gasịrị? Kpọọ *347*55# ka e kpọọ gị.",
    bio_title: "Jiri mkpịsị aka gị",
    bio_sub: "Ọ dị ngwa karịa ide, ọ naghị apụ na ekwentị a.",
    bio_on: "Gbanye mkpịsị aka",
    bio_later: "Ọ bụghị ugbu a",
    step: "NZỌÙKWỤ",
    e0_title: "Ọ bụ gị bụ nke a?",
    e0_sub: "Site na ndekọ ụgwọ ọnwa gị.",
    e0_wrong: "Ihe adịghị mma — gwa HR",
    e1_title: "Họrọ uru ezinaụlọ gị",
    e1_sub: "A na-ewepụ ya na ụgwọ ọnwa gị kwa ọnwa.",
    e2_title: "Onye ka a ga-akwụ?",
    e2_sub: "Kpọọ opekempe mmadụ abụọ, ka a ghara igbochi ịkwụ ụgwọ.",
    add_person: "Tinye onye ọzọ",
    done_title: "Ị bụ onye so site na 1 Ọktoba.",
    done_sub: "₦2,500 mbụ gị ga-esi na ụgwọ ọnwa Septemba pụta. Ọ dịghị ihe ị ga-akwụ taa.",
    your_id: "CSP-ID GỊ",
    id_note: "Gwa ezinụlọ gị nọmba a. A ga-ajụ onye ọ bụla na-arịọ ego maka gị ya.",
    go_home: "Gaa na otu m",
    greeting: "Ụtụtụ ọma",
    if_you_die: "NCHEDO NDỤ MAKA EZINỤLỌ GỊ",
    paid_to: "A ga-akwụ",
    accident_amount: "Ọ bụrụ na ihe mberede kpatara ya",
    see_cover: "Hụ uru ezinaụlọ m",
    report_accident: "Kọọ ihe mberede",
    report_sub: "Oge ọ bụla. Ọ na-arụ ọrụ na-enweghị netwọk.",
    make_claim: "Rịọ ego",
    claim_sub: "Mmadụ nwụrụ",
    claim_status: "A na-enyocha arịrịọ gị",
    claim_status_sub: "Akụkụ mbụ nke uru ezinaụlọ, ₦250,000. Ọ dịghị ihe a chọrọ n'aka gị.",
    attention: "Ọ CHỌRỌ NLEBARA ANYA GỊ",
    confirm_benes: "Kwenye onye a ga-akwụ",
    confirm_benes_sub: "E kwenyere ya ọnwa 14 gara aga",
    offline_note: "Enweghị netwọk. Na-egosi ihe anyị chekwara na 08:12 — otu gị ka dị.",
    card_title: "Kaadị nchebe m",
    card_sub: "Echekwara na ekwentị a. Ọ na-emeghe na-enweghị netwọk.",
    csp_id: "CSP-ID",
    in_force: "ONYE SO SITE NA",
    scan_note: "Onye ọrụ ọ bụla nwere ike nyochaa nke a na-enweghị netwọk iji kwado na ị bụ onye so.",
    save_phone: "Chekwaa na ekwentị",
    share_hr: "Kesaa na HR",
    device: "NGWAỌRỤ",
    trusted: "A tụkwasịrị obi",
    device_note: "Ọ bụrụ na ekwentị a furu, kpọọ anyị, anyị ga-ewepụ ntụkwasị obi ozugbo.",
    cover_title: "Uru ezinaụlọ gị",
    cover_sub: "Atụmatụ Standard · ₦2,500 kwa ọnwa",
    disclaimer: "Uru ndị a bụ ihe atụ, ha dabere na iwu otu na nkwenye iwu.",
    benes_title: "Onye a ga-akwụ",
    benes_sub: "Ọ bụrụ na aha ndị a emeghị ọhụrụ, ịkwụ ụgwọ nwere ike were ọnwa kama ụbọchị.",
    shares_title: "Òkè ga-aghọta 100%",
    confirm_correct: "Kwenye na ndị a ziri ezi",
    ask_again: "Anyị ga-ajụ ọzọ n'ime ọnwa 12.",
    benes_total_ok: "Òkè ruru 100%.",
    benes_total_off: "Òkè ruru {total}% — ọ ghaghị ịbụ 100%.",
    benes_unshared_one: "A kpọrọ {name} aha mana o nweghị òkè — nye ya òkè karịrị 0% ma ọ bụ wepụ ya tupu ị chekwaa.",
    benes_unshared_many: "A kpọrọ {names} aha mana ha enweghị òkè — nye onye ọ bụla òkè karịrị 0% ma ọ bụ wepụ ha tupu ị chekwaa.",
    benes_zero_flag: "Enweghị òkè ọzọ",
    benes_save: "Chekwaa òkè a",
    benes_saving: "A na-echekwa…",
    benes_undo: "Weghachite mgbanwe m",
    benes_saved: "Echekwalaala. Nke a bụ òkè anyị na-ejide ugbu a.",
    benes_refused: "A jụrụ nke ahụ.",
    benes_remove: "Wepụ",
    benes_add_now: "Tinye na ndị a ga-akwụ",
    benes_share_of: "Òkè {name}, na pasent",
    benes_name_label: "AHA ZURU EZU",
    benes_relation_label: "MMEKỌRỊTA",
    benes_share_label: "ÒKÈ (%)",
    benes_add_hint: "Òkè ha na-esi na 100% pụta — belata òkè onye ọzọ iji nweta ohere.",
    benes_missing_name: "Onye ọ bụla chọrọ aha na mmekọrịta tupu ị chekwaa.",
    acc_title: "Kọọ ihe mberede",
    saved_note: "Echekwara na ekwentị a. Ọ ga-eziga onwe ya mgbe netwọk bịara.",
    call_us: "Ọ siri ike? Kpọọ 0700 277 7836, anyị ga-edejupụta ya",
    docs_note: "Sepụta foto akwụkwọ ọ bụla. Ọ bụrụ na ọ doghị anya, ọ dị mma — mmadụ na-agụ ha.",
    funeral_first: "Ego uru ezinaụlọ na-abụ nke mbụ",
    funeral_first_sub: "₦250,000 n'ime ụbọchị ọrụ 2–5, iche na uru ezinaụlọ ₦5,000,000.",
    claim_ref: "Anyị nwetara ya. Nọmba gị bụ",
    assessor_note: "A na-enye onye ọrụ uru n'ime otu ụbọchị ọrụ. Ị ga-enweta SMS ọ bụrụgodị na ị nweghị netwọk.",
    funeral_benefit: "Ịkwụ ụgwọ uru ezinaụlọ mbụ",
    now_title: "IHE NA-EME UGBU A",
    now_head: "Onye ọrụ uru na-enyocha akwụkwọ",
    now_body: "A. Bello, ọfịs Ego Uru. Ọ dịghị ihe ị ga-eme.",
    msg_assessor: "Zigaara onye ọrụ uru ozi",
    separate_title: "Uru ezinaụlọ ₦5,000,000 dị iche",
    separate_sub: "Emeghere ya dịka CLM-2026-0085, ụbọchị ọrụ 10–20.",
    audit_note: "Nzọụkwụ ọ bụla nwere oge, enweghị ike idezi ya. Kpọọ *347*55*84#.",
    paid_title: "Ihe ị kwụrụ",
    paid_sub: "Kpọmkwem site na faịlụ ụgwọ ọnwa. Anyị enweghị ike idezi ya.",
    across_months: "n'ime ọnwa 14",
    recent: "NKE NSO",
    deduction: "Mwepụ ụgwọ ọnwa",
    download: "Budata akwụkwọ (CSV)",
    fam_title: "Uru ezinaụlọ",
    fam_sub: "Ọ bụ nhọrọ, gị na-akwụ ya, na elu atụmatụ onye ọrụ.",
    add_family: "Tinye onye ezinụlọ",
    new_total: "Nchikota ọnwa ọhụrụ",
    new_total_sub: "₦2,500 atụmatụ onye ọrụ kwa ọnwa, site na Ọktoba.",
    language: "ASỤSỤ",
    bene_page_title: "Ịrịọ ego maka onye nwụrụ anwụ",
    bene_page_sub: "Ị chọghị akaụntụ ma ọ bụ ekwentị ha. Anyị ga-elele aha gị n'ime ndị ha kpọrọ.",
    their_id: "CSP-ID HA MA Ọ BỤ NỌMBA ỌRỤ",
    your_number: "NỌMBA EKWENTỊ GỊ",
    no_id_note: "Enweghị CSP-ID? Onye ọrụ HR ha nwere ike chọta ya. Kpọọ 0700 277 7836.",
    start_funeral: "Malite arịrịọ uru ezinaụlọ",
    funeral_target: "Ịkwụ ụgwọ uru ezinaụlọ mbụ na-eche ụbọchị ọrụ 2–5.",
    acc_q: ["Onye merụrụ ahụ?", "Kedu mgbe o mere?", "Ebee o mere?", "Onye ọ bụla nọ n'ụlọ ọgwụ ugbu a?"],
    acc_o: [["Mụ onwe m", "Di/nwunye m", "Nwa m"], ["Taa", "Ụnyaahụ", "N'izu a"], ["N'okporo ụzọ", "N'ọrụ", "N'ụlọ", "Ebe ọzọ"], ["Ee, ugbu a", "A gwọrọ ya hapụ ya", "Ọ dịghị ụlọ ọgwụ"]],
    acc_send: "Zipụ akụkọ",
    cl_q: ["Gịnị mere?", "Onye ka ị na-arịọ maka ya?", "Zitere anyị akwụkwọ anọ", "Lelee ma ọ ziri ezi", "Anataala arịrịọ gị"],
    cl_h: ["Akwụkwọ ndị a bụ otu maka ezinaụlọ niile.", "Ị nwere ike ịkọ maka onwe gị ma ọ bụ maka onye so na mmemme nwụrụ.", "Sepụta foto nke ọ bụla. Ndị ọzọ nwere ike bịa emesịa.", "Ozugbo i zipụrụ ya, nzọụkwụ nwere oge, enweghị ike ịgbanwe ya.", "Nọmba BEN-2026-0091"],
    cl_o: [["Mmadụ nwụrụ"], ["Mụ onwe m", "Di/nwunye m", "Onye so na mmemme nwụrụ"]],
    cl_cta: ["Ọzọ", "Ọzọ", "Ha dị njikere", "Zipụ arịrịọ m", "Soro nke a"],
    sched: ["Nchedo ndụ", "Nchedo ihe mberede", "Nkwarụ na-adigide", "Nkwarụ nwa oge", "Ụgwọ ụlọ ọgwụ mberede", "Ịkwụ ụgwọ uru ezinaụlọ mbụ", "Agụmakwụkwọ ụmụaka"],
    stages: ["Ị gwara anyị", "Anyị nwetara akwụkwọ gị", "Anyị na-enyocha ha", "Anyị ga-asị ee ma ọ bụ mba", "Ego ruru banki gị"],
    stage_when: ["Tọz 27 Ọgọst, 10:14", "Fraị 28 Ọgọst, 15:02", "Malitere Sat 29 Ọgọst", "A tụrụ anya Wen 2 Septemba", "GTBank 4471"],
    tabs: ["Ụlọ", "Arịrịọ", "Kaadị", "Ezinụlọ", "Ọzọ"],
    rec_k: ["Aha", "Ọkwa", "Ministri", "Ụbọchị ọmụmụ", "Ụgwọ ọnwa"],
    more_i: ["Ihe m kwụrụ", "Onye a ga-akwụ", "Kaadị nchebe m", "Uru ezinaụlọ", "Gaa na HR", "Pụọ"],
    docs_n: ["Akwụkwọ ọnwụ", "Kaadị njirimara gị", "Nkọwa banki gị", "Akụkọ ndị uwe ojii"],
    docs_s: ["E sepụtara foto", "E sepụtara foto", "GTBank ••4471", "Naanị ma ọ bụrụ mberede"],
    docs_a: ["Sepụta ọzọ", "Sepụta ọzọ", "Gbanwee", "Tinye"],
    sum_k: ["Arịrịọ", "Onye so", "Onye na-erite uru", "Akwụkwọ", "A kwụrụ"],
    fam_n: ["Di/nwunye", "Ada, 14", "Nwa nwoke, 9"],
    sp_title: "Onye na-akwụ gị ụgwọ ọnwa?",
    sp_sub: "Nke a na-ekpebi otú a ga-esi nata ₦2,500 gị — na ihe ga-eme ma ọ kwụsị.",
    sp_o: ["Ministri ma ọ bụ ụlọ ọrụ gọọmentị etiti", "Gọọmentị steeti", "Ụlọ ọrụ, ụlọ akwụkwọ ma ọ bụ ụlọ ọgwụ", "Ọ dịghị onye — m na-akwụ n'onwe m"],
    sp_d: ["A na-akwụ site na IPPIS", "Ọfịs ụgwọ ọnwa steeti", "Ụgwọ ọnwa ụlọ ọrụ nkeonwe", "Ọrụ nke gị, ma ọ bụ ezumike nká"],
    sp_note: "Nke ọ bụla ị họrọ, ị nwekwara ike kwụọ site na kaadị. Ọ dịghị onye ga-atụfu otu n'ihi na ọfịs ụgwọ ọnwa na-egbu oge.",
    vf_title: "Kwado onye ị bụ",
    vf_sub: "Nyocha abụọ na ndekọ nke gị.",
    vf_k: ["NIN", "Akaụntụ banki (BVN)", "Ọrụ gị"],
    vf_v: ["Adaeze N. Okafor · 4 Nov 1987", "GTBank ••4471", "Ministri Agụmakwụkwọ Etiti"],
    vf_s: ["Dabara", "Dabara", "Na-eche faịlụ ụgwọ ọnwa"],
    vf_note: "Onye ọrụ gị na-akwado gị na faịlụ ụgwọ ọnwa kwa ọnwa, ọ bụghị ugbu a. Otu gị na-amalite ụbọchị anatara onyinye ₦2,500 mbụ — faịlụ ahụ na-agwa anyị naanị onye natara ya.",
    vf_cta: "Ọ bụ m",
    pay_title: "Otú ị na-akwụ",
    pay_sub: "₦2,500 a month, taken from your salary before it reaches you.",
    pay_primary: "ỤZỌ MBỤ",
    pay_p_head: "Mwepụ ụgwọ ọnwa",
    pay_p_body: "A na-ewepụ ya tupu ụgwọ ọnwa rute banki gị.",
    pay_if_title: "Ọ bụrụ na mwepụ abịaghị",
    pay_if_body: "We wait 7 days for the payroll file. If nothing arrives, membership continues for 60 days of grace, and we warn you three times before it ends.",
    pay_grace: ["ụbọchị faịlụ", "nchere ụbọchị 7", "amara ụbọchị 60"],
    pay_move_title: "Ọ bụrụ na ị kwaga, lara ezumike ma ọ bụ hapụ ọrụ",
    pay_move_body: "Your membership moves with you. If your new MDA runs the scheme, you go onto its schedule with the same CSP-ID and the same start date.",
    pay_next: "Nnata na-esote",
    src: ["Ụgwọ ọnwa", "Na-eche"],
    ct_src_pending: "Ọ NỌGHỊ NA FAỊLỤ",
    ct_note: "Ọnwa na-aghọ akwụkwọ ndụ naanị mgbe ọfịs ụgwọ ọnwa weghachiri faịlụ ya. Tupu mgbe ahụ ọ na-anọ ntụ — anyị agaghị agwa gị na ị kwụrụ mgbe anyị na-amaghị.",
    ct_legend: ["Akwadoro", "Na-eche faịlụ"],
    home_pay_head: "Mwepụ Ọgọst erughị",
    home_pay_sub: "The payroll file has not arrived yet. Your membership continues.",
    home_pay_ok: "₦2,500 na-esote na 28 Septemba",
    more_pay: "Otú m na-akwụ",
  },
  pcm: {
    tagline: "Protection for you and your family, dem go take am from your salary.",
    continue: "Continue",
    back: "Go back",
    or: "OR",
    and: "and",
    size_note: "E dey work even if network slow · 4.1 MB",
    signin_title: "Enta",
    signin_sub: "Use any one wey you get.",
    google: "Use Google",
    phone_btn: "Use my phone number",
    bene_title: "Request benefit for person wey don die",
    bene_sub: "You no need account. You need their CSP-ID.",
    hr_title: "I be HR officer",
    hr_sub: "Enta with your MDA email",
    ussd_note: "No data? Dial *347*55# or message 0700 277 7836 for WhatsApp.",
    phone_title: "Wetin be your number?",
    phone_sub: "E must be di number wey dey your payroll record.",
    phone_label: "PHONE NUMBER",
    send_code: "Send me code",
    otp_title: "Enter di 6 numbers",
    otp_sub: "We send SMS go",
    resend: "Send again for",
    wrong_code: "Dat code no correct or e don expire. Two tries remain.",
    voice_fallback: "No SMS after 2 minutes? Dial *347*55# make dem call you.",
    bio_title: "Use your finger",
    bio_sub: "E fast pass typing, and e no dey leave dis phone.",
    bio_on: "Turn am on",
    bio_later: "Not now",
    step: "STEP",
    e0_title: "Na you be dis?",
    e0_sub: "From your payroll record.",
    e0_wrong: "Something no correct — tell HR",
    e1_title: "Choose your family benefit",
    e1_sub: "Dem go take am from your salary every month.",
    e2_title: "Who dem go pay?",
    e2_sub: "Name at least two people, so benefit request no go delay.",
    add_person: "Add another person",
    done_title: "Your membership start from 1 October.",
    done_sub: "Your first ₦2,500 go comot from September salary. You no go pay anything today.",
    your_id: "YOUR CSP-ID",
    id_note: "Tell your family dis number. Anybody wey wan request benefit for you go need am.",
    go_home: "Go my membership",
    greeting: "Good morning",
    if_you_die: "LIFE COVER FOR YOUR FAMILY",
    paid_to: "Dem go pay",
    accident_amount: "If na accident cause am",
    see_cover: "See my family benefit",
    report_accident: "Report accident",
    report_sub: "Any time. E dey work without network.",
    make_claim: "Request benefit",
    claim_sub: "Person don die",
    claim_status: "Dem dey check your benefit request",
    claim_status_sub: "First part of di family benefit, ₦250,000. Dem no need anything from you.",
    attention: "E NEED YOUR ATTENTION",
    confirm_benes: "Confirm who dem go pay",
    confirm_benes_sub: "You last confirm am 14 months ago",
    offline_note: "No network. We dey show wetin we save by 08:12 — your membership still dey active.",
    card_title: "My protection card",
    card_sub: "E dey save for dis phone. E open without network.",
    csp_id: "CSP-ID",
    in_force: "MEMBER SINCE",
    scan_note: "Any officer can scan dis offline to confirm say your membership dey active.",
    save_phone: "Save to phone",
    share_hr: "Share with HR",
    device: "DEVICE",
    trusted: "Trusted",
    device_note: "If you lose dis phone, call di line, we go remove am sharp sharp.",
    cover_title: "Your family benefit",
    cover_sub: "Standard plan · ₦2,500 every month",
    disclaimer: "Dis benefits na example. Dem still need scheme rules and legal check.",
    benes_title: "Who dem go pay",
    benes_sub: "If dis names old, benefit request can take months instead of days.",
    shares_title: "Di share must reach 100%",
    confirm_correct: "Confirm say dis one correct",
    ask_again: "We go ask again in 12 months.",
    benes_total_ok: "Di share don reach 100%.",
    benes_total_off: "Di share don reach {total}% — e must reach 100%.",
    benes_unshared_one: "{name} dey for list but e no get share — give am share pass 0% or remove am before you save.",
    benes_unshared_many: "{names} dey for list but dem no get share — give each of dem share pass 0% or remove dem before you save.",
    benes_zero_flag: "No share yet",
    benes_save: "Save dis split",
    benes_saving: "E dey save…",
    benes_undo: "Cancel di changes wey I make",
    benes_saved: "E don save. Na dis split we dey hold now.",
    benes_refused: "Dem refuse am.",
    benes_remove: "Remove",
    benes_add_now: "Add to my beneficiaries",
    benes_share_of: "{name} share, for percent",
    benes_name_label: "FULL NAME",
    benes_relation_label: "RELATION",
    benes_share_label: "SHARE (%)",
    benes_add_hint: "Dia share dey come out from di 100% — reduce anoda pesin own to make space.",
    benes_missing_name: "Evri pesin need name and relation before you save.",
    acc_title: "Report accident",
    saved_note: "E dey save for dis phone. E go send by itself when network come.",
    call_us: "E hard? Call 0700 277 7836, we go fill am for you",
    docs_note: "Snap every paper. If e blurry no problem — person dey read am, no machine.",
    funeral_first: "First family benefit money come first",
    funeral_first_sub: "₦250,000 within 2–5 working days, separate from di ₦5,000,000 family benefit.",
    claim_ref: "We get am. Your reference na",
    assessor_note: "Dem go give you benefit officer within one working day. You go get SMS even if you offline.",
    funeral_benefit: "First benefit payment",
    now_title: "WETIN DEY HAPPEN NOW",
    now_head: "Benefit officer dey check di papers",
    now_body: "A. Bello, Benefit Fund office. You no need do anything.",
    msg_assessor: "Message benefit officer",
    separate_title: "Di ₦5,000,000 family benefit na separate one",
    separate_sub: "E don open as CLM-2026-0085, 10–20 working days.",
    audit_note: "Every stage get time stamp, nobody can change am after. Dial *347*55*84#.",
    paid_title: "Wetin you don pay",
    paid_sub: "Straight from di payroll file. We no fit change am.",
    across_months: "for 14 months",
    recent: "RECENT",
    deduction: "Payroll deduction",
    download: "Download statement (CSV)",
    fam_title: "Family benefit",
    fam_sub: "Optional, na you dey pay am, on top di employer plan.",
    add_family: "Add family member",
    new_total: "New monthly total",
    new_total_sub: "₦2,500 every month for di employer plan, from October.",
    language: "LANGUAGE",
    bene_page_title: "Requesting benefit for person wey don die",
    bene_page_sub: "You no need account or their phone. We go check your name against di people dem name.",
    their_id: "THEIR CSP-ID OR SERVICE NUMBER",
    your_number: "YOUR PHONE NUMBER",
    no_id_note: "No CSP-ID? Their HR officer can find am. Call 0700 277 7836.",
    start_funeral: "Start di benefit request",
    funeral_target: "Di first benefit payment dey target 2–5 working days.",
    acc_q: ["Who injure?", "When e happen?", "Where e happen?", "Anybody dey hospital now?"],
    acc_o: [["Na me", "My husband/wife", "My pikin"], ["Today", "Yesterday", "Earlier dis week"], ["For road", "For work", "For house", "Somewhere else"], ["Yes, right now", "Dem treat and discharge", "No hospital"]],
    acc_send: "Send report",
    cl_q: ["Wetin happen?", "Who you dey request benefit for?", "Send us four papers", "Check say dis one correct", "Your benefit request don enta"],
    cl_h: ["Di papers na di same for every family.", "You can report for yourself or for member wey don die.", "Snap each one. Di rest you can add later.", "Once you send am, di stages get time stamp and nobody can change am.", "Reference BEN-2026-0091"],
    cl_o: [["Person don die"], ["Myself", "My husband/wife", "Member wey don die"]],
    cl_cta: ["Next", "Next", "Dem ready", "Send my benefit request", "Track dis request"],
    sched: ["Life cover", "Accident cover", "Permanent disability", "Temporary disability", "Accident hospital bills", "First benefit payment", "Children school"],
    stages: ["You tell us", "We collect your papers", "We dey check dem", "We go talk yes or no", "Money reach your bank"],
    stage_when: ["Thu 27 August, 10:14", "Fri 28 August, 15:02", "Start Sat 29 August", "Around Wed 2 September", "GTBank end 4471"],
    tabs: ["Home", "Requests", "Card", "Family", "More"],
    rec_k: ["Name", "Grade", "Ministry", "Date of birth", "Monthly gross"],
    more_i: ["Wetin I don pay", "Who dem go pay", "My protection card", "Family benefit", "Switch to HR view", "Sign out"],
    docs_n: ["Death certificate", "Your ID card", "Your bank details", "Police report"],
    docs_s: ["We snap am", "We snap am", "GTBank ••4471", "Only if na accident"],
    docs_a: ["Snap again", "Snap again", "Change", "Add"],
    sum_k: ["Benefit request", "Member", "Beneficiary", "Papers", "Dem go pay"],
    fam_n: ["Husband/wife", "Daughter, 14", "Son, 9"],
    sp_title: "Who dey pay your salary?",
    sp_sub: "Dis one go decide how dem go collect your ₦2,500 — and wetin happen if e stop.",
    sp_o: ["Federal ministry or agency", "State government", "Company, school or hospital", "Nobody — I dey pay myself"],
    sp_d: ["Dem pay through IPPIS", "State payroll office dey pay", "Private employer payroll", "Self-employed, informal, or retired"],
    sp_note: "Any one you pick, you can still pay with card. Nobody go lose membership because payroll office slow.",
    vf_title: "Confirm say na you",
    vf_sub: "Two checks against your own record.",
    vf_k: ["NIN", "Bank account (BVN)", "Your work"],
    vf_v: ["Adaeze N. Okafor · 4 Nov 1987", "GTBank ••4471", "Federal Ministry of Education"],
    vf_s: ["E match", "E match", "We dey wait for payroll file"],
    vf_note: "Your employer confirm you inside di monthly payroll file, no be dis moment. Your membership start di day dem collect your first ₦2,500 contribution — di file just tell us who collect am.",
    vf_cta: "Na me",
    pay_title: "How you dey pay",
    pay_sub: "₦2,500 a month, taken from your salary before it reaches you.",
    pay_primary: "MAIN WAY",
    pay_p_head: "Salary deduction",
    pay_p_body: "Dem take am before salary reach your bank.",
    pay_if_title: "If di deduction no come",
    pay_if_body: "We wait 7 days for the payroll file. If nothing arrives, membership continues for 60 days of grace, and we warn you three times before it ends.",
    pay_grace: ["file due", "7-day wait", "60-day grace"],
    pay_move_title: "If you transfer, retire or leave",
    pay_move_body: "Your membership moves with you. If your new MDA runs the scheme, you go onto its schedule with the same CSP-ID and the same start date.",
    pay_next: "Next collection",
    src: ["Payroll", "Waiting"],
    ct_src_pending: "E NEVER ENTER FILE",
    ct_note: "Month only turn green when payroll office return dem remittance file. Before den e stay grey — we no go tell you say you pay when we no know yet.",
    ct_legend: ["Confirmed", "Dey wait for file"],
    home_pay_head: "August deduction no arrive",
    home_pay_sub: "The payroll file has not arrived yet. Your membership continues.",
    home_pay_ok: "Next ₦2,500 on 28 September",
    more_pay: "How I dey pay",
  },
}
