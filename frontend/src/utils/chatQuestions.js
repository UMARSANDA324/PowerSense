// Keep quick questions bilingual even when a visitor has selected a language
// for free text. Clicking a question carries the language of that question.
export const quickQuestions = [
  { text: "Why is there no light?", locale: "en" },
  { text: "Me yasa babu wuta?", locale: "ha" },
  { text: "When will power return?", locale: "en" },
  { text: "Yaushe wuta za ta dawo?", locale: "ha" },
  { text: "What is the current voltage?", locale: "en" },
  { text: "Nawa ne ƙarfin lantarki?", locale: "ha" },
  { text: "Is my fridge safe?", locale: "en" },
  { text: "Kayan lantarkina suna lafiya?", locale: "ha" },
  { text: "Can I use my AC?", locale: "en" },
  { text: "Is there voltage fluctuation?", locale: "en" },
  { text: "Should I disconnect my appliances?", locale: "en" },
  { text: "Lafiyar layin nan fa?", locale: "ha" },
  { text: "How is my feeder health?", locale: "en" },
  { text: "Most unstable feeders?", locale: "en" },
  { text: "Low voltage issues", locale: "en" }
];
export const chatLocale = (selected, quickLocale) =>
  quickLocale === "ha" || quickLocale === "en" ? quickLocale :
    selected === "ha" || selected === "en" ? selected : undefined;
