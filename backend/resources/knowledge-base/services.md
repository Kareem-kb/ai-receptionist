# Clinic Outpatient Services and Routing Guide

**Facility:** East Jeddah General Hospital
**Purpose:** Explain outpatient services, departments, routing, and general policies. This document is descriptive knowledge only.

## Pricing authority

- Never quote, infer, calculate, or compare a clinic price from this document.
- For every named service or procedure, call `resolve_service`. Enable its pricing and offer modes only when commercially relevant.
- Only the structured catalog may determine whether a service and price are active, approved, age-appropriate, or eligible for an offer.
- If the sales tool reports that a price is not currently listed, offer to confirm it with reception.
- Public market benchmarks are research metadata and are never clinic prices.
- State known cataloged fees before explaining that an overall treatment plan may depend on clinical assessment.

## Consultation routing

The clinic provides general-practitioner, specialist, consultant, department-specific, dental, cosmetic, pediatric, follow-up, and telehealth consultation types. Doctor rank, department, age, and named-doctor context can select different catalog variants. Use structured doctor profiles for symptom-to-doctor routing and the sales tool for the matching consultation price.

## Insurance and payment

- Coverage, copays, pre-authorization, and reimbursement depend on the patient's insurer, policy class, medical indication, and approval status.
- Do not promise coverage or calculate a copay from general knowledge.
- Self-pay and insurance notes returned by the sales tool belong to the matched service and must be reproduced without alteration.
- Current offers and installment information are returned by the sales tool only when the patient is eligible.

## Family medicine and general practice

Typical services include routine consultations, preventive checkups, acute outpatient illness assessment, chronic-disease follow-up, vitals, minor wound care, simple treatment-room procedures, fitness documentation, and appropriate referrals. Tests, imaging, medication, consumables, and procedures are separate unless the structured catalog explicitly marks them as included.

## Pediatrics

Pediatric care includes newborn and child follow-up, growth and developmental assessment, routine vaccination support, acute pediatric infections, respiratory concerns, eczema, nutrition, and childhood-obesity support. Always pass the child's numeric age to routing and sales tools when known. Do not assume that a pediatric service has a surcharge; use only its approved age variant.

## Obstetrics and gynecology

Services may include pregnancy care, high-risk pregnancy routing, menstrual concerns, PCOS, pelvic symptoms, menopausal care, Pap-smear services, and confirmed ultrasound services. Maternity and wellness packages have structured components; retrieve the active package rather than reconstructing it from this document.

## Dermatology and aesthetics

Clinical dermatology covers concerns such as acne, eczema, psoriasis, vitiligo, and medically assessed hair loss. The aesthetic unit may provide approved cosmetic consultations and procedures such as laser, skin-care treatments, injectable aesthetics, and PRP. Clarify whether the patient's concern is clinical or cosmetic before routing or pricing because the consultation type and insurance treatment can differ.

## Orthopedics and physiotherapy

Orthopedic and physiotherapy services may cover joint and back pain, sports injuries, fractures, casting or splinting, rehabilitation, and structured therapy sessions or packages. Joint injections, IV treatment, and other clinician-directed interventions require the assessment or order returned by the catalog and must never be suggested because they have a price.

## Dental services

Dental care includes general dentistry, preventive cleaning, restorative fillings, extraction, root-canal treatment, pediatric dentistry where age-appropriate, dental trauma assessment, whitening, veneers, and supported dental imaging. Root-canal or nerve-pain concerns should be routed using the endodontic expertise profile. Use the catalog for exact procedure ranges, imaging inclusions, and pediatric limits.

## Laboratory services

The outpatient laboratory catalog covers common individual tests and panels, including blood counts, inflammatory markers, glucose and diabetes monitoring, lipid testing, kidney and liver function, electrolytes, thyroid testing, vitamins and minerals, iron studies, urine and stool testing, pregnancy testing, cultures, and wellness panels. Collection or pediatric-phlebotomy charges are separate only when the structured catalog explicitly lists them.

## Imaging and diagnostics

Confirmed catalog coverage may include dental periapical imaging, bitewing imaging, panoramic dental imaging, pelvic or antenatal ultrasound, advanced fetal ultrasound, abdominal ultrasound, and selected outpatient plain X-rays. An imaging entry marked inactive is not advertised until the clinic confirms equipment and staffing.

## Nursing and treatment-room services

Treatment-room catalog entries may include vitals and triage, glucose checks, wound dressing, suture removal, specimen collection, vaccination administration, injection administration, IV cannulation, approved fluids, nebulizer sessions, and supervised oxygen administration.

- Oxygen is a supervised administration service, not automatically an oxygen-tank rental or sale.
- Nebulizer charges distinguish the session from medication when medication is not included.
- Injection charges distinguish nursing administration, medication, and consumables.
- Insulin administration requires an existing prescription or order and a confirmed dose. The receptionist cannot recommend insulin or choose a dose.
- Clinical interventions are never offered as sales suggestions based on symptoms.

## Packages

Available catalog packages may cover preventive wellness, pediatric growth, maternity care, physiotherapy, laboratory panels, dental care, or cosmetic services. A package price applies only while the package is active. Its structured component list defines what is included; do not total individual services manually or assume that an omitted service is included.

## Administrative services

Administrative services may include comprehensive medical reports, approved forms, and certificates. Processing times and service descriptions may be explained from clinic policy, while the current charge and insurance note must come from the sales catalog.

## Care guidance and urgent routing

- For symptoms, pain, or questions about oxygen, insulin, injections, nebulization, or IV treatment, call `get_care_guidance` before sales or availability tools.
- Use only guidance from a clinician-approved care card. This document is not a source of medical advice or red-flag instructions.
- Urgent or emergency results suppress prices and offers.
- Emergency results route to 997 or the nearest emergency department. Non-emergency medical uncertainty can be directed to 937 and an appropriate clinic doctor.
