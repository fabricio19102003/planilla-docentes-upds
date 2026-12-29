# First access of the students with their birth date

Branch `feat/student-first-access`, on top of `feat/enrollment-changes`. In production 1 of 3.231 students has an account; summer enrollment opens on 2027-01-04. Every student has a birth date on file.

## Specs
- F1 A student without an account enters with their document number and their birth date as day, month and year, eight digits («05032001»); the usual separators are accepted («05/03/2001», «5-3-2001»). The account is created at that moment; nothing is created beforehand.
- F2 That access only allows choosing a password. No other data of the student is given, stored or shown until it is chosen. The new password follows today's rules and cannot be the birth date nor the document in any usual spelling.
- F3 Once the password is chosen, the birth date never opens that account again.
- F4 Against guessing: after 5 wrong attempts for the same document the initial access is closed for 15 minutes, counted in the database (several API processes), whatever the address they come from; the existing limits per address stay. The answer is the same for an unknown document, a wrong date, a student with an account and a blocked one, and takes the same time.
- F5 For who forgets the password, Registro resets the access from the student's record after checking who they are: the account goes back to the birth date and its open sessions end. The random temporary key stays available, for a student whose birth date is wrong or missing. A disabled account cannot enter in either way.
- F6 Registro sees in the record whether the student never entered, entered and when, or is waiting to choose a password. First accesses, resets and blocks go to the activity log, never the date typed.
- F7 A setting turns the initial access with the birth date off without a new version.
- F8 The login screen explains it (es «tú», pt-BR): the first time, the birth date, with an example; what to do when it does not work: go to Registro. The guide explains it to Registro.

## Tasks
- [ ] T1 [F1-F8] Backend, screens and guide.

## Log
- L1 (user, 2026-12-29): «mi idea es que todos tengan una passwd por deffault y al primer login que lo tengan que cambiar». Told that one key for everybody lets anyone who knows a document take the account, and that the birth date has a smaller form of the same risk, they chose «Fecha de nacimiento como contraseña inicial». No WhatsApp. Recovery by a link to the email on file is left for the support module.
- L2 (production, counts only): 3.231 birth dates, 2.627 different, no more than 4 students per date, no placeholder dates, no documents equal after normalizing.
