const Notification = require("../models/Notification");
const PushDevice = require("../models/PushDevice");
const CareCircleMember = require("../models/CareCircleMember");
const { formatClock, formatDay } = require("./clock.util");
const { chatReceivedToken, callToken } = require("./token.util");
const { CAREOS_ROLES, CARETAKER_ROLES, FAMILY_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");

/**
 * Notifications: save one entry per person, then push to their phones through Expo's push service.
 *
 * Push text goes through Expo and Google and can show on a locked phone, so it never contains
 * readings, note text, task titles, medicine names or amounts of money. Those are only shown inside the app.
 */

const PUSH_TIMEOUT_MS = 4000;
const PUSH_BATCH = 100;

const PUSH_TEXT = {
  en: {
    CHECK_IN: [
      "Daily message",
      (d) =>
        ({
          OK: `👍 ${d.patientName} is OK today.`,
          UNWELL: `${d.patientName} does not feel well. Please call.`,
          CALL_ME: `${d.patientName} asks you to call.`,
          COME: `${d.patientName} asks somebody to come.`,
          NEED_THINGS: `${d.patientName} needs something. Please call.`,
        })[d.feeling],
    ],
    CHECK_IN_MISSED: ["No message yet today", (d) => `${d.patientName} has not said "I am OK" by ${formatClock(d.time)}. Please call.`],
    CHECK_IN_REMINDER: ["Good morning", () => `How are you today? Tap "I am OK today" so your family knows.`],
    WITH_PATIENT_ASK: ["Daily routine", (d) => `${d.actorName} is with ${d.patientName} and asks to mark meals and water. Please answer in CareOS.`],
    WITH_PATIENT_ANSWER: ["Daily routine", (d) => ({ ALWAYS: `You can now mark ${d.patientName}'s meals, water and daily routine.`, TODAY: `You can mark ${d.patientName}'s meals, water and daily routine today.`, OFF: `${d.patientName}'s daily routine: you can see it, but not mark it now.` })[d.mode]],
    CALL: [(d) => (d.video ? "Video call" : "Call"), (d) => (d.everyone ? `${d.actorName} is calling everyone in ${d.patientName}'s group. Open CareOS to answer.` : `${d.actorName} is calling you. Open CareOS to answer.`)],
    CALL_MISSED: [(d) => (d.video ? "Missed video call" : "Missed call"), (d) => (d.everyone ? `${d.actorName} called everyone in ${d.patientName}'s group.` : `${d.actorName} called you.`)],
    CHAT_MESSAGE: ["New message", (d) => (d.chatId === "all" ? `${d.actorName} wrote to everyone in ${d.patientName}'s group.` : `${d.actorName} sent you a message.`)],
    TASK_ASSIGNED: ["New task for you", (d) => `${d.actorName} gave you a task for ${d.patientName}.`],
    NOTE_URGENT: ["Urgent note", (d) => `${d.actorName} wrote an urgent note about ${d.patientName}.`],
    VITAL_ABNORMAL: ["Health reading needs attention", (d) => `Please check ${d.patientName}'s new reading.`],
    MEMBER_JOINED: ["New family member", (d) => `${d.actorName} joined ${d.patientName}'s family group.`],
    SOS: ["🆘 SOS: help needed", (d) => `${d.actorName} needs help now (${d.patientName}'s family). Open CareOS or call.`],
    SOS_OVER: ["SOS is over", (d) => `${d.actorName} marked the SOS in ${d.patientName}'s family as over.`],
    DOSE_MISSED: ["Medicine not marked as given", (d) => `${d.patientName}'s ${formatClock(d.time)} medicine is not marked as given yet. Please check.`],
    STOCK_LOW: ["Medicine is finishing", (d) => `Some of ${d.patientName}'s medicines need to be bought soon. Open CareOS to see the list.`],
    EXPENSE_ADDED: [
      "New care expense",
      (d) => (d.receiverName ? `${d.actorName} wrote down that money was given back. Please check in CareOS.` : `${d.actorName} added an expense for ${d.patientName}. Open CareOS to see it.`),
    ],
    MEDICINE_CHANGED: [
      "Medicine list changed",
      (d) =>
        ({
          ADDED: `${d.actorName} added a medicine. Please check it in CareOS.`,
          CHANGED: `${d.actorName} changed a medicine. Please check it in CareOS.`,
          STOPPED: `${d.actorName} stopped a medicine. Please check it in CareOS.`,
        })[d.change],
    ],
    VISIT_SOON: [
      "Doctor visit",
      (d) => `${d.patientName} has a doctor visit ${d.when === "TODAY" ? "today" : "tomorrow"}${d.time ? ` at ${formatClock(d.time)}` : ""}. See what to take with you.`,
    ],
    VISIT_REQUEST: [
      "Visit request",
      (d) =>
        d.answer === "CANCELLED"
          ? `${d.actorName} cancelled ${d.patientName}'s visit on ${visitAt(d, "en")}.`
          : `${d.actorName} asked for a visit for ${d.patientName} on ${visitAt(d, "en")}. Please accept, reschedule or cancel.`,
    ],
    VISIT_REPLY: [
      "Doctor's answer",
      (d) =>
        ({
          ACCEPTED: `${d.actorName} accepted ${d.patientName}'s visit on ${visitAt(d, "en")}.`,
          RESCHEDULED: `${d.actorName} moved ${d.patientName}'s visit to ${visitAt(d, "en")}. Open CareOS to see why.`,
          CANCELLED: `${d.actorName} cancelled ${d.patientName}'s visit on ${visitAt(d, "en")}. Open CareOS to see why.`,
        })[d.answer],
    ],
  },
  hi: {
    CHECK_IN: [
      "रोज़ का संदेश",
      (d) =>
        ({
          OK: `👍 ${d.patientName} आज ठीक हैं।`,
          UNWELL: `${d.patientName} की तबीयत ठीक नहीं है। कृपया फ़ोन करें।`,
          CALL_ME: `${d.patientName} चाहते हैं कि आप फ़ोन करें।`,
          COME: `${d.patientName} चाहते हैं कि कोई उनके पास आए।`,
          NEED_THINGS: `${d.patientName} को कुछ चाहिए। कृपया फ़ोन करें।`,
        })[d.feeling],
    ],
    CHECK_IN_MISSED: ["आज अभी तक कोई संदेश नहीं", (d) => `${d.patientName} ने ${formatClock(d.time)} तक "मैं ठीक हूँ" नहीं बताया है। कृपया फ़ोन करें।`],
    CHECK_IN_REMINDER: ["सुप्रभात", () => `आज आप कैसे हैं? "आज मैं ठीक हूँ" दबाएँ, ताकि परिवार को पता चले।`],
    WITH_PATIENT_ASK: ["रोज़ की दिनचर्या", (d) => `${d.actorName} अभी ${d.patientName} के साथ हैं और खाना-पानी दर्ज करना चाहते हैं। कृपया CareOS में जवाब दें।`],
    WITH_PATIENT_ANSWER: ["रोज़ की दिनचर्या", (d) => ({ ALWAYS: `अब आप ${d.patientName} का खाना, पानी और दिनचर्या दर्ज कर सकते हैं।`, TODAY: `आज आप ${d.patientName} का खाना, पानी और दिनचर्या दर्ज कर सकते हैं।`, OFF: `${d.patientName} की दिनचर्या: आप देख सकते हैं, पर अभी दर्ज नहीं कर सकते।` })[d.mode]],
    CALL: [(d) => (d.video ? "वीडियो कॉल" : "कॉल"), (d) => (d.everyone ? `${d.actorName} ${d.patientName} के ग्रुप में सबको कॉल कर रहे हैं। जवाब देने के लिए CareOS खोलें।` : `${d.actorName} आपको कॉल कर रहे हैं। जवाब देने के लिए CareOS खोलें।`)],
    CALL_MISSED: [(d) => (d.video ? "मिस्ड वीडियो कॉल" : "मिस्ड कॉल"), (d) => (d.everyone ? `${d.actorName} ने ${d.patientName} के ग्रुप में सबको कॉल किया था।` : `${d.actorName} ने आपको कॉल किया था।`)],
    CHAT_MESSAGE: ["नया संदेश", (d) => (d.chatId === "all" ? `${d.actorName} ने ${d.patientName} के समूह में सबको संदेश भेजा है।` : `${d.actorName} ने आपको संदेश भेजा है।`)],
    TASK_ASSIGNED: ["आपके लिए नया काम", (d) => `${d.actorName} ने आपको ${d.patientName} के लिए एक काम दिया है।`],
    NOTE_URGENT: ["ज़रूरी नोट", (d) => `${d.actorName} ने ${d.patientName} के बारे में ज़रूरी नोट लिखा है।`],
    VITAL_ABNORMAL: ["रीडिंग पर ध्यान दें", (d) => `कृपया ${d.patientName} की नई रीडिंग देखें।`],
    MEMBER_JOINED: ["परिवार में नया सदस्य", (d) => `${d.actorName} अब ${d.patientName} के परिवार समूह में हैं।`],
    SOS: ["🆘 SOS: मदद चाहिए", (d) => `${d.actorName} को अभी मदद चाहिए (${d.patientName} का परिवार)। CareOS खोलें या फ़ोन करें।`],
    SOS_OVER: ["SOS ख़त्म हुआ", (d) => `${d.actorName} ने ${d.patientName} के परिवार का SOS ख़त्म किया।`],
    DOSE_MISSED: ["दवा दी गई या नहीं?", (d) => `${d.patientName} की ${formatClock(d.time)} की दवा अभी तक "दी गई" नहीं की गई है। कृपया देखें।`],
    STOCK_LOW: ["दवाई ख़त्म होने वाली है", (d) => `${d.patientName} की कुछ दवाइयाँ जल्दी ख़रीदनी हैं। सूची देखने के लिए CareOS खोलें।`],
    EXPENSE_ADDED: [
      "देखभाल का नया खर्च",
      (d) => (d.receiverName ? `${d.actorName} ने लिखा है कि पैसे लौटा दिए गए। कृपया CareOS में देखें।` : `${d.actorName} ने ${d.patientName} के लिए एक खर्च जोड़ा। देखने के लिए CareOS खोलें।`),
    ],
    MEDICINE_CHANGED: [
      "दवाइयों की सूची बदली",
      (d) =>
        ({
          ADDED: `${d.actorName} ने एक दवाई जोड़ी है। कृपया CareOS में देखें।`,
          CHANGED: `${d.actorName} ने एक दवाई बदली है। कृपया CareOS में देखें।`,
          STOPPED: `${d.actorName} ने एक दवाई बंद की है। कृपया CareOS में देखें।`,
        })[d.change],
    ],
    VISIT_SOON: [
      "डॉक्टर के पास जाना है",
      (d) => `${d.patientName} को ${d.when === "TODAY" ? "आज" : "कल"}${d.time ? ` ${formatClock(d.time)} पर` : ""} डॉक्टर के पास जाना है। देखें कि साथ क्या ले जाना है।`,
    ],
    VISIT_REQUEST: [
      "विज़िट का अनुरोध",
      (d) =>
        d.answer === "CANCELLED"
          ? `${d.actorName} ने ${d.patientName} की ${visitAt(d, "hi")} की विज़िट रद्द कर दी।`
          : `${d.actorName} ने ${d.patientName} के लिए ${visitAt(d, "hi")} को विज़िट माँगी है। कृपया मानें, समय बदलें या रद्द करें।`,
    ],
    VISIT_REPLY: [
      "डॉक्टर का जवाब",
      (d) =>
        ({
          ACCEPTED: `${d.actorName} ने ${d.patientName} की ${visitAt(d, "hi")} की विज़िट मान ली।`,
          RESCHEDULED: `${d.actorName} ने ${d.patientName} की विज़िट ${visitAt(d, "hi")} कर दी। कारण CareOS में देखें।`,
          CANCELLED: `${d.actorName} ने ${d.patientName} की ${visitAt(d, "hi")} की विज़िट रद्द कर दी। कारण CareOS में देखें।`,
        })[d.answer],
    ],
  },
  te: {
    CHECK_IN: [
      "రోజువారీ సందేశం",
      (d) =>
        ({
          OK: `👍 ${d.patientName} ఈరోజు బాగున్నారు.`,
          UNWELL: `${d.patientName} కు ఒంట్లో బాగాలేదు. దయచేసి కాల్ చేయండి.`,
          CALL_ME: `${d.patientName} మిమ్మల్ని కాల్ చేయమంటున్నారు.`,
          COME: `${d.patientName} ఎవరైనా రావాలని అడుగుతున్నారు.`,
          NEED_THINGS: `${d.patientName} కు ఏదో కావాలి. దయచేసి కాల్ చేయండి.`,
        })[d.feeling],
    ],
    CHECK_IN_MISSED: ["ఈరోజు ఇంకా సందేశం లేదు", (d) => `${d.patientName} ${formatClock(d.time)} వరకు "నేను బాగున్నాను" అని చెప్పలేదు. దయచేసి కాల్ చేయండి.`],
    CHECK_IN_REMINDER: ["శుభోదయం", () => `ఈరోజు మీరు ఎలా ఉన్నారు? కుటుంబానికి తెలిసేలా "ఈరోజు నేను బాగున్నాను" నొక్కండి.`],
    WITH_PATIENT_ASK: ["రోజువారీ దినచర్య", (d) => `${d.actorName} ఇప్పుడు ${d.patientName} దగ్గర ఉన్నారు, భోజనం, నీళ్లు గుర్తించడానికి అడుగుతున్నారు. దయచేసి CareOSలో సమాధానం ఇవ్వండి.`],
    WITH_PATIENT_ANSWER: ["రోజువారీ దినచర్య", (d) => ({ ALWAYS: `ఇప్పుడు మీరు ${d.patientName} భోజనం, నీళ్లు, దినచర్య గుర్తించవచ్చు.`, TODAY: `ఈరోజు మీరు ${d.patientName} భోజనం, నీళ్లు, దినచర్య గుర్తించవచ్చు.`, OFF: `${d.patientName} దినచర్య: మీరు చూడవచ్చు, కానీ ఇప్పుడు గుర్తించలేరు.` })[d.mode]],
    CALL: [(d) => (d.video ? "వీడియో కాల్" : "కాల్"), (d) => (d.everyone ? `${d.actorName} ${d.patientName} గ్రూప్‌లో అందరికీ కాల్ చేస్తున్నారు. మాట్లాడటానికి CareOS తెరవండి.` : `${d.actorName} మీకు కాల్ చేస్తున్నారు. మాట్లాడటానికి CareOS తెరవండి.`)],
    CALL_MISSED: [(d) => (d.video ? "మిస్డ్ వీడియో కాల్" : "మిస్డ్ కాల్"), (d) => (d.everyone ? `${d.actorName} ${d.patientName} గ్రూప్‌లో అందరికీ కాల్ చేశారు.` : `${d.actorName} మీకు కాల్ చేశారు.`)],
    CHAT_MESSAGE: ["కొత్త మెసేజ్", (d) => (d.chatId === "all" ? `${d.patientName} గ్రూప్‌లో ${d.actorName} అందరికీ మెసేజ్ పంపారు.` : `${d.actorName} మీకు మెసేజ్ పంపారు.`)],
    TASK_ASSIGNED: ["మీకు కొత్త పని", (d) => `${d.actorName} మీకు ${d.patientName} కోసం ఒక పని ఇచ్చారు.`],
    NOTE_URGENT: ["అత్యవసర నోట్", (d) => `${d.actorName} ${d.patientName} గురించి అత్యవసర నోట్ రాశారు.`],
    VITAL_ABNORMAL: ["రీడింగ్‌ను గమనించండి", (d) => `దయచేసి ${d.patientName} కొత్త రీడింగ్ చూడండి.`],
    MEMBER_JOINED: ["కుటుంబంలో కొత్త సభ్యులు", (d) => `${d.actorName} ${d.patientName} కుటుంబ గ్రూప్‌లో చేరారు.`],
    SOS: ["🆘 SOS: సహాయం కావాలి", (d) => `${d.actorName} కు ఇప్పుడే సహాయం కావాలి (${d.patientName} కుటుంబం). CareOS తెరవండి లేదా కాల్ చేయండి.`],
    SOS_OVER: ["SOS ముగిసింది", (d) => `${d.patientName} కుటుంబంలోని SOS ముగిసిందని ${d.actorName} చెప్పారు.`],
    DOSE_MISSED: ["మందు ఇచ్చినట్టు గుర్తించలేదు", (d) => `${d.patientName} ${formatClock(d.time)} మందు ఇచ్చినట్టు ఇంకా గుర్తించలేదు. దయచేసి చూడండి.`],
    STOCK_LOW: ["మందులు అయిపోతున్నాయి", (d) => `${d.patientName} మందులు కొన్ని త్వరలో కొనాలి. జాబితా కోసం CareOS తెరవండి.`],
    EXPENSE_ADDED: [
      "కొత్త సంరక్షణ ఖర్చు",
      (d) => (d.receiverName ? `డబ్బు తిరిగి ఇచ్చినట్లు ${d.actorName} రాశారు. దయచేసి CareOS లో చూడండి.` : `${d.actorName} ${d.patientName} కోసం ఒక ఖర్చు చేర్చారు. చూడటానికి CareOS తెరవండి.`),
    ],
    MEDICINE_CHANGED: [
      "మందుల జాబితా మారింది",
      (d) =>
        ({
          ADDED: `${d.actorName} ఒక మందు చేర్చారు. దయచేసి CareOS లో చూడండి.`,
          CHANGED: `${d.actorName} ఒక మందు మార్చారు. దయచేసి CareOS లో చూడండి.`,
          STOPPED: `${d.actorName} ఒక మందు ఆపారు. దయచేసి CareOS లో చూడండి.`,
        })[d.change],
    ],
    VISIT_SOON: [
      "డాక్టర్ విజిట్",
      (d) => `${d.patientName} కు ${d.when === "TODAY" ? "ఈరోజు" : "రేపు"}${d.time ? ` ${formatClock(d.time)}కు` : ""} డాక్టర్ విజిట్ ఉంది. ఏమి తీసుకెళ్ళాలో చూడండి.`,
    ],
    VISIT_REQUEST: [
      "విజిట్ అభ్యర్థన",
      (d) =>
        d.answer === "CANCELLED"
          ? `${d.actorName} ${d.patientName} ${visitAt(d, "te")} విజిట్‌ను రద్దు చేశారు.`
          : `${d.actorName} ${d.patientName} కోసం ${visitAt(d, "te")} విజిట్ అడిగారు. ఒప్పుకోండి, సమయం మార్చండి లేదా రద్దు చేయండి.`,
    ],
    VISIT_REPLY: [
      "డాక్టర్ జవాబు",
      (d) =>
        ({
          ACCEPTED: `${d.actorName} ${d.patientName} ${visitAt(d, "te")} విజిట్‌కు ఒప్పుకున్నారు.`,
          RESCHEDULED: `${d.actorName} ${d.patientName} విజిట్‌ను ${visitAt(d, "te")}కు మార్చారు. కారణం CareOS లో చూడండి.`,
          CANCELLED: `${d.actorName} ${d.patientName} ${visitAt(d, "te")} విజిట్‌ను రద్దు చేశారు. కారణం CareOS లో చూడండి.`,
        })[d.answer],
    ],
  },
  ta: {
    CHECK_IN: [
      "தினசரி செய்தி",
      (d) =>
        ({
          OK: `👍 ${d.patientName} இன்று நலமாக இருக்கிறார்.`,
          UNWELL: `${d.patientName} க்கு உடல்நிலை சரியில்லை. அழைக்கவும்.`,
          CALL_ME: `${d.patientName} உங்களை அழைக்கச் சொல்கிறார்.`,
          COME: `${d.patientName} யாராவது வர வேண்டும் என்று கேட்கிறார்.`,
          NEED_THINGS: `${d.patientName} க்கு ஏதோ வேண்டும். அழைக்கவும்.`,
        })[d.feeling],
    ],
    CHECK_IN_MISSED: ["இன்று இன்னும் செய்தி இல்லை", (d) => `${d.patientName} ${formatClock(d.time)} வரை "நான் நலம்" என்று சொல்லவில்லை. அழைக்கவும்.`],
    CHECK_IN_REMINDER: ["காலை வணக்கம்", () => `இன்று எப்படி இருக்கிறீர்கள்? குடும்பத்துக்குத் தெரிய "இன்று நான் நலம்" என்பதைத் தட்டவும்.`],
    WITH_PATIENT_ASK: ["தினசரி வழக்கம்", (d) => `${d.actorName} இப்போது ${d.patientName} உடன் இருக்கிறார், உணவு, தண்ணீரைக் குறிக்கக் கேட்கிறார். CareOS இல் பதில் சொல்லவும்.`],
    WITH_PATIENT_ANSWER: ["தினசரி வழக்கம்", (d) => ({ ALWAYS: `இனி நீங்கள் ${d.patientName} இன் உணவு, தண்ணீர், தினசரி வழக்கத்தைக் குறிக்கலாம்.`, TODAY: `இன்று நீங்கள் ${d.patientName} இன் உணவு, தண்ணீர், தினசரி வழக்கத்தைக் குறிக்கலாம்.`, OFF: `${d.patientName} இன் தினசரி வழக்கம்: நீங்கள் பார்க்கலாம், ஆனால் இப்போது குறிக்க முடியாது.` })[d.mode]],
    CALL: [(d) => (d.video ? "வீடியோ அழைப்பு" : "அழைப்பு"), (d) => (d.everyone ? `${d.actorName} ${d.patientName} குழுவில் அனைவரையும் அழைக்கிறார். பேச CareOS ஐத் திறக்கவும்.` : `${d.actorName} உங்களை அழைக்கிறார். பேச CareOS ஐத் திறக்கவும்.`)],
    CALL_MISSED: [(d) => (d.video ? "தவறிய வீடியோ அழைப்பு" : "தவறிய அழைப்பு"), (d) => (d.everyone ? `${d.actorName} ${d.patientName} குழுவில் அனைவரையும் அழைத்தார்.` : `${d.actorName} உங்களை அழைத்தார்.`)],
    CHAT_MESSAGE: ["புதிய செய்தி", (d) => (d.chatId === "all" ? `${d.patientName} குழுவில் ${d.actorName} அனைவருக்கும் செய்தி அனுப்பினார்.` : `${d.actorName} உங்களுக்குச் செய்தி அனுப்பினார்.`)],
    TASK_ASSIGNED: ["உங்களுக்குப் புதிய வேலை", (d) => `${d.actorName} உங்களுக்கு ${d.patientName} க்காக ஒரு வேலை கொடுத்தார்.`],
    NOTE_URGENT: ["அவசரக் குறிப்பு", (d) => `${d.actorName} ${d.patientName} பற்றி அவசரக் குறிப்பு எழுதினார்.`],
    VITAL_ABNORMAL: ["அளவைக் கவனிக்கவும்", (d) => `${d.patientName} இன் புதிய அளவைப் பார்க்கவும்.`],
    MEMBER_JOINED: ["குடும்பத்தில் புதிய உறுப்பினர்", (d) => `${d.actorName} ${d.patientName} குடும்பக் குழுவில் சேர்ந்தார்.`],
    SOS: ["🆘 SOS: உதவி வேண்டும்", (d) => `${d.actorName} க்கு இப்போதே உதவி வேண்டும் (${d.patientName} குடும்பம்). CareOS திறக்கவும் அல்லது அழைக்கவும்.`],
    SOS_OVER: ["SOS முடிந்தது", (d) => `${d.patientName} குடும்பத்தின் SOS முடிந்தது என்று ${d.actorName} குறித்தார்.`],
    DOSE_MISSED: ["மருந்து கொடுத்ததாகக் குறிக்கப்படவில்லை", (d) => `${d.patientName} இன் ${formatClock(d.time)} மருந்து கொடுத்ததாக இன்னும் குறிக்கப்படவில்லை. பார்க்கவும்.`],
    STOCK_LOW: ["மருந்து தீர்ந்துகொண்டிருக்கிறது", (d) => `${d.patientName} இன் சில மருந்துகளை விரைவில் வாங்க வேண்டும். பட்டியலுக்கு CareOS திறக்கவும்.`],
    EXPENSE_ADDED: [
      "புதிய பராமரிப்புச் செலவு",
      (d) => (d.receiverName ? `பணம் திருப்பிக் கொடுக்கப்பட்டதாக ${d.actorName} எழுதியுள்ளார். CareOS இல் பார்க்கவும்.` : `${d.actorName} ${d.patientName} க்காக ஒரு செலவைச் சேர்த்தார். பார்க்க CareOS ஐத் திறக்கவும்.`),
    ],
    MEDICINE_CHANGED: [
      "மருந்துப் பட்டியல் மாறியது",
      (d) =>
        ({
          ADDED: `${d.actorName} ஒரு மருந்தைச் சேர்த்தார். CareOS இல் பார்க்கவும்.`,
          CHANGED: `${d.actorName} ஒரு மருந்தை மாற்றினார். CareOS இல் பார்க்கவும்.`,
          STOPPED: `${d.actorName} ஒரு மருந்தை நிறுத்தினார். CareOS இல் பார்க்கவும்.`,
        })[d.change],
    ],
    VISIT_SOON: [
      "டாக்டர் சந்திப்பு",
      (d) => `${d.patientName} க்கு ${d.when === "TODAY" ? "இன்று" : "நாளை"}${d.time ? ` ${formatClock(d.time)} மணிக்கு` : ""} டாக்டர் சந்திப்பு உள்ளது. எதை எடுத்துச் செல்வது என்று பார்க்கவும்.`,
    ],
    VISIT_REQUEST: [
      "சந்திப்புக் கோரிக்கை",
      (d) =>
        d.answer === "CANCELLED"
          ? `${d.actorName} ${d.patientName} இன் ${visitAt(d, "ta")} சந்திப்பை ரத்து செய்தார்.`
          : `${d.actorName} ${d.patientName} க்காக ${visitAt(d, "ta")} சந்திப்பு கேட்டுள்ளார். ஏற்கவும், நேரத்தை மாற்றவும் அல்லது ரத்து செய்யவும்.`,
    ],
    VISIT_REPLY: [
      "டாக்டரின் பதில்",
      (d) =>
        ({
          ACCEPTED: `${d.actorName} ${d.patientName} இன் ${visitAt(d, "ta")} சந்திப்பை ஏற்றார்.`,
          RESCHEDULED: `${d.actorName} ${d.patientName} இன் சந்திப்பை ${visitAt(d, "ta")} க்கு மாற்றினார். காரணத்தை CareOS இல் பார்க்கவும்.`,
          CANCELLED: `${d.actorName} ${d.patientName} இன் ${visitAt(d, "ta")} சந்திப்பை ரத்து செய்தார். காரணத்தை CareOS இல் பார்க்கவும்.`,
        })[d.answer],
    ],
  },
  kn: {
    CHECK_IN: [
      "ದೈನಂದಿನ ಸಂದೇಶ",
      (d) =>
        ({
          OK: `👍 ${d.patientName} ಇಂದು ಚೆನ್ನಾಗಿದ್ದಾರೆ.`,
          UNWELL: `${d.patientName} ಅವರಿಗೆ ಹುಷಾರಿಲ್ಲ. ದಯವಿಟ್ಟು ಕರೆ ಮಾಡಿ.`,
          CALL_ME: `${d.patientName} ನಿಮಗೆ ಕರೆ ಮಾಡಲು ಹೇಳುತ್ತಿದ್ದಾರೆ.`,
          COME: `${d.patientName} ಯಾರಾದರೂ ಬರಬೇಕೆಂದು ಕೇಳುತ್ತಿದ್ದಾರೆ.`,
          NEED_THINGS: `${d.patientName} ಅವರಿಗೆ ಏನೋ ಬೇಕು. ದಯವಿಟ್ಟು ಕರೆ ಮಾಡಿ.`,
        })[d.feeling],
    ],
    CHECK_IN_MISSED: ["ಇಂದು ಇನ್ನೂ ಸಂದೇಶ ಇಲ್ಲ", (d) => `${d.patientName} ${formatClock(d.time)} ರವರೆಗೆ "ನಾನು ಚೆನ್ನಾಗಿದ್ದೇನೆ" ಎಂದು ಹೇಳಿಲ್ಲ. ದಯವಿಟ್ಟು ಕರೆ ಮಾಡಿ.`],
    CHECK_IN_REMINDER: ["ಶುಭೋದಯ", () => `ಇಂದು ನೀವು ಹೇಗಿದ್ದೀರಿ? ಕುಟುಂಬಕ್ಕೆ ತಿಳಿಯಲು "ಇಂದು ನಾನು ಚೆನ್ನಾಗಿದ್ದೇನೆ" ಒತ್ತಿ.`],
    WITH_PATIENT_ASK: ["ದಿನಚರಿ", (d) => `${d.actorName} ಈಗ ${d.patientName} ಜೊತೆ ಇದ್ದಾರೆ, ಊಟ, ನೀರು ಗುರುತಿಸಲು ಕೇಳುತ್ತಿದ್ದಾರೆ. ದಯವಿಟ್ಟು CareOS ನಲ್ಲಿ ಉತ್ತರಿಸಿ.`],
    WITH_PATIENT_ANSWER: ["ದಿನಚರಿ", (d) => ({ ALWAYS: `ಈಗ ನೀವು ${d.patientName} ಅವರ ಊಟ, ನೀರು, ದಿನಚರಿ ಗುರುತಿಸಬಹುದು.`, TODAY: `ಇಂದು ನೀವು ${d.patientName} ಅವರ ಊಟ, ನೀರು, ದಿನಚರಿ ಗುರುತಿಸಬಹುದು.`, OFF: `${d.patientName} ಅವರ ದಿನಚರಿ: ನೀವು ನೋಡಬಹುದು, ಆದರೆ ಈಗ ಗುರುತಿಸಲಾಗದು.` })[d.mode]],
    CALL: [(d) => (d.video ? "ವೀಡಿಯೊ ಕರೆ" : "ಕರೆ"), (d) => (d.everyone ? `${d.actorName} ${d.patientName} ಗುಂಪಿನಲ್ಲಿ ಎಲ್ಲರಿಗೂ ಕರೆ ಮಾಡುತ್ತಿದ್ದಾರೆ. ಮಾತನಾಡಲು CareOS ತೆರೆಯಿರಿ.` : `${d.actorName} ನಿಮಗೆ ಕರೆ ಮಾಡುತ್ತಿದ್ದಾರೆ. ಮಾತನಾಡಲು CareOS ತೆರೆಯಿರಿ.`)],
    CALL_MISSED: [(d) => (d.video ? "ತಪ್ಪಿದ ವೀಡಿಯೊ ಕರೆ" : "ತಪ್ಪಿದ ಕರೆ"), (d) => (d.everyone ? `${d.actorName} ${d.patientName} ಗುಂಪಿನಲ್ಲಿ ಎಲ್ಲರಿಗೂ ಕರೆ ಮಾಡಿದ್ದರು.` : `${d.actorName} ನಿಮಗೆ ಕರೆ ಮಾಡಿದ್ದರು.`)],
    CHAT_MESSAGE: ["ಹೊಸ ಸಂದೇಶ", (d) => (d.chatId === "all" ? `${d.patientName} ಗುಂಪಿನಲ್ಲಿ ${d.actorName} ಎಲ್ಲರಿಗೂ ಸಂದೇಶ ಕಳುಹಿಸಿದ್ದಾರೆ.` : `${d.actorName} ನಿಮಗೆ ಸಂದೇಶ ಕಳುಹಿಸಿದ್ದಾರೆ.`)],
    TASK_ASSIGNED: ["ನಿಮಗೆ ಹೊಸ ಕೆಲಸ", (d) => `${d.actorName} ನಿಮಗೆ ${d.patientName} ಗಾಗಿ ಒಂದು ಕೆಲಸ ಕೊಟ್ಟಿದ್ದಾರೆ.`],
    NOTE_URGENT: ["ತುರ್ತು ಟಿಪ್ಪಣಿ", (d) => `${d.actorName} ${d.patientName} ಬಗ್ಗೆ ತುರ್ತು ಟಿಪ್ಪಣಿ ಬರೆದಿದ್ದಾರೆ.`],
    VITAL_ABNORMAL: ["ರೀಡಿಂಗ್ ಗಮನಿಸಿ", (d) => `ದಯವಿಟ್ಟು ${d.patientName} ಅವರ ಹೊಸ ರೀಡಿಂಗ್ ನೋಡಿ.`],
    MEMBER_JOINED: ["ಕುಟುಂಬದಲ್ಲಿ ಹೊಸ ಸದಸ್ಯರು", (d) => `${d.actorName} ${d.patientName} ಕುಟುಂಬ ಗುಂಪಿಗೆ ಸೇರಿದ್ದಾರೆ.`],
    SOS: ["🆘 SOS: ಸಹಾಯ ಬೇಕು", (d) => `${d.actorName} ಗೆ ಈಗಲೇ ಸಹಾಯ ಬೇಕು (${d.patientName} ಕುಟುಂಬ). CareOS ತೆರೆಯಿರಿ ಅಥವಾ ಕರೆ ಮಾಡಿ.`],
    SOS_OVER: ["SOS ಮುಗಿದಿದೆ", (d) => `${d.patientName} ಕುಟುಂಬದ SOS ಮುಗಿದಿದೆ ಎಂದು ${d.actorName} ತಿಳಿಸಿದ್ದಾರೆ.`],
    DOSE_MISSED: ["ಔಷಧಿ ಕೊಟ್ಟಿದೆ ಎಂದು ಗುರುತಿಸಿಲ್ಲ", (d) => `${d.patientName} ಅವರ ${formatClock(d.time)} ಔಷಧಿ ಕೊಟ್ಟಿದೆ ಎಂದು ಇನ್ನೂ ಗುರುತಿಸಿಲ್ಲ. ದಯವಿಟ್ಟು ನೋಡಿ.`],
    STOCK_LOW: ["ಔಷಧಿ ಮುಗಿಯುತ್ತಿದೆ", (d) => `${d.patientName} ಅವರ ಕೆಲವು ಔಷಧಿಗಳನ್ನು ಶೀಘ್ರದಲ್ಲೇ ಖರೀದಿಸಬೇಕು. ಪಟ್ಟಿಗಾಗಿ CareOS ತೆರೆಯಿರಿ.`],
    EXPENSE_ADDED: [
      "ಹೊಸ ಆರೈಕೆ ಖರ್ಚು",
      (d) => (d.receiverName ? `ಹಣ ಹಿಂತಿರುಗಿಸಲಾಗಿದೆ ಎಂದು ${d.actorName} ಬರೆದಿದ್ದಾರೆ. ದಯವಿಟ್ಟು CareOS ನಲ್ಲಿ ನೋಡಿ.` : `${d.actorName} ${d.patientName} ಗಾಗಿ ಒಂದು ಖರ್ಚು ಸೇರಿಸಿದ್ದಾರೆ. ನೋಡಲು CareOS ತೆರೆಯಿರಿ.`),
    ],
    MEDICINE_CHANGED: [
      "ಔಷಧಿ ಪಟ್ಟಿ ಬದಲಾಗಿದೆ",
      (d) =>
        ({
          ADDED: `${d.actorName} ಒಂದು ಔಷಧಿ ಸೇರಿಸಿದ್ದಾರೆ. ದಯವಿಟ್ಟು CareOS ನಲ್ಲಿ ನೋಡಿ.`,
          CHANGED: `${d.actorName} ಒಂದು ಔಷಧಿ ಬದಲಾಯಿಸಿದ್ದಾರೆ. ದಯವಿಟ್ಟು CareOS ನಲ್ಲಿ ನೋಡಿ.`,
          STOPPED: `${d.actorName} ಒಂದು ಔಷಧಿ ನಿಲ್ಲಿಸಿದ್ದಾರೆ. ದಯವಿಟ್ಟು CareOS ನಲ್ಲಿ ನೋಡಿ.`,
        })[d.change],
    ],
    VISIT_SOON: [
      "ಡಾಕ್ಟರ್ ಭೇಟಿ",
      (d) => `${d.patientName} ಅವರಿಗೆ ${d.when === "TODAY" ? "ಇಂದು" : "ನಾಳೆ"}${d.time ? ` ${formatClock(d.time)} ಕ್ಕೆ` : ""} ಡಾಕ್ಟರ್ ಭೇಟಿ ಇದೆ. ಏನು ತೆಗೆದುಕೊಂಡು ಹೋಗಬೇಕು ಎಂದು ನೋಡಿ.`,
    ],
    VISIT_REQUEST: [
      "ಭೇಟಿ ವಿನಂತಿ",
      (d) =>
        d.answer === "CANCELLED"
          ? `${d.actorName} ${d.patientName} ಅವರ ${visitAt(d, "kn")} ಭೇಟಿಯನ್ನು ರದ್ದುಮಾಡಿದ್ದಾರೆ.`
          : `${d.actorName} ${d.patientName} ಗಾಗಿ ${visitAt(d, "kn")} ಭೇಟಿ ಕೇಳಿದ್ದಾರೆ. ಒಪ್ಪಿಕೊಳ್ಳಿ, ಸಮಯ ಬದಲಾಯಿಸಿ ಅಥವಾ ರದ್ದುಮಾಡಿ.`,
    ],
    VISIT_REPLY: [
      "ಡಾಕ್ಟರ್ ಉತ್ತರ",
      (d) =>
        ({
          ACCEPTED: `${d.actorName} ${d.patientName} ಅವರ ${visitAt(d, "kn")} ಭೇಟಿಗೆ ಒಪ್ಪಿದ್ದಾರೆ.`,
          RESCHEDULED: `${d.actorName} ${d.patientName} ಅವರ ಭೇಟಿಯನ್ನು ${visitAt(d, "kn")} ಕ್ಕೆ ಬದಲಾಯಿಸಿದ್ದಾರೆ. ಕಾರಣವನ್ನು CareOS ನಲ್ಲಿ ನೋಡಿ.`,
          CANCELLED: `${d.actorName} ${d.patientName} ಅವರ ${visitAt(d, "kn")} ಭೇಟಿಯನ್ನು ರದ್ದುಮಾಡಿದ್ದಾರೆ. ಕಾರಣವನ್ನು CareOS ನಲ್ಲಿ ನೋಡಿ.`,
        })[d.answer],
    ],
  },
};

/** "24 Dec, 10:30 AM" — never the reason or the note: a push can be read on a locked phone. */
function visitAt(d, language) {
  return [formatDay(d.date, language), d.time ? formatClock(d.time) : null].filter(Boolean).join(", ");
}

/** Apps older than these types open the Medicines screen; newer ones go by `screen`. */
const PUSH_TYPE = { DOSE_MISSED: { type: "MEDICINE" }, STOCK_LOW: { type: "MEDICINE", screen: "shopping" }, MEDICINE_CHANGED: { type: "MEDICINE", screen: "medicine" } };

/**
 * Android channels with their own sound and vibration, made by the app. Versions that do not have one use their default.
 * An SOS rings like an alarm for two minutes on app 1.3.0 and later (modules/sos-alarm in the app).
 */
const PUSH_CHANNEL = { SOS: "sos", DOSE_MISSED: "dose_missed", CHECK_IN_MISSED: "check_in", CALL: "calls" };
/** A phone that was off must not ring for a call that is long over. */
const PUSH_SECONDS = { CALL: 45, CALL_STOPPED: 60 };
/** Only for the app itself: nothing is shown. */
const isSilent = (type) => type === "CALL_STOPPED";
/** "I am OK" is good news and rings like any other message; the rest should not be overlooked. */
const channelOf = ({ type, data }) => PUSH_CHANNEL[type] || (type === "CHECK_IN" && data.feeling !== "OK" ? "check_in" : "family");

/** "Amlodipine 5mg" — without repeating the dose when the name already has it ("Metformin 500mg"). */
const medicineLabel = ({ name, dosage }) => {
  const dose = (dosage || "").trim();
  return dose && !name.toLowerCase().includes(dose.toLowerCase()) ? `${name} ${dose}` : name;
};

const sendPush = async (saved) => {
  const byUser = new Map(saved.map((n) => [n.user.toString(), n]));
  const devices = await PushDevice.find({ user: { $in: [...byUser.keys()] } }).lean();

  for (let i = 0; i < devices.length; i += PUSH_BATCH) {
    const batch = devices.slice(i, i + PUSH_BATCH);
    const messages = batch.map((device) => {
      const n = byUser.get(device.user.toString());
      const [title, body] = PUSH_TEXT[device.language][n.type] ?? [];
      return {
        to: device.token,
        ...(!isSilent(n.type) && {
          title: typeof title === "function" ? title(n.data) : title,
          body: body(n.data),
          sound: "default",
          channelId: channelOf(n),
        }),
        priority: "high",
        ...(PUSH_SECONDS[n.type] && { ttl: PUSH_SECONDS[n.type] }),
        data: {
          ...(n._id && { id: n._id.toString() }),
          ...(PUSH_TYPE[n.type] || { type: n.type }),
          circleId: n.careCircle.toString(),
          ...(n.data.taskId && { taskId: n.data.taskId }),
          ...(n.data.sosId && { sosId: n.data.sosId }),
          ...(n.data.visitId && { visitId: n.data.visitId }),
          ...(n.data.personId && { personId: n.data.personId }),
          ...(n.data.expenseId && { expenseId: n.data.expenseId }),
          ...(n.data.medicineId && { medicineId: n.data.medicineId }),
          ...(n.data.chatId && { chatId: n.data.chatId, received: n.data.received }),
          ...(n.data.callId && {
            callId: n.data.callId,
            video: !!n.data.video,
            everyone: !!n.data.everyone,
            actorName: n.data.actorName,
            patientName: n.data.patientName,
            ...(n.data.slip && { slip: n.data.slip, seconds: n.data.seconds }),
          }),
        },
      };
    });

    const response = await fetch(process.env.EXPO_PUSH_URL || "https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    });
    const tickets = (await response.json()).data || [];

    const gone = batch
      .filter((_, index) => tickets[index]?.details?.error === "DeviceNotRegistered")
      .map((device) => device.token);
    if (gone.length) await PushDevice.deleteMany({ token: { $in: gone } });

    const failed = tickets.filter((t) => t.status === "error" && t.details?.error !== "DeviceNotRegistered");
    if (failed.length) console.error("Push not accepted:", failed.length, failed[0].details?.error || "");
  }
};

/**
 * Never throws: a notification problem must not fail the save that caused it.
 * Awaited by callers, because a serverless function can stop as soon as the reply is sent.
 */
const notifyUsers = async ({ userIds, careCircle, actor, type, data }) => {
  try {
    const actorId = actor._id.toString();
    const targets = [...new Set(userIds.map(String))].filter((id) => id !== actorId);
    if (!targets.length) return;

    const saved = await Notification.insertMany(
      targets.map((user) => ({
        user,
        careCircle: careCircle._id,
        type,
        data: {
          actorName: actor.name,
          patientName: careCircle.careRecipient?.fullName || careCircle.name,
          ...data,
        },
      }))
    );
    await sendPush(saved);
  } catch (error) {
    console.error("Notification failed:", type, error.name);
  }
};

/**
 * A chat message: only a push, never an entry behind the bell (the chat has its own unread number).
 * The push does not have the message itself, because it can be read on a locked phone.
 * The phone confirms `message` when the push arrives (two ticks for the writer), and loads its text from us.
 */
const notifyChat = async ({ careCircle, actor, userIds, chatId, chat, message }) => {
  try {
    if (!userIds.length) return;
    const data = { actorName: actor.name, patientName: careCircle.careRecipient?.fullName || careCircle.name, chatId };
    await sendPush(
      userIds.map((user) => ({
        user,
        careCircle: careCircle._id,
        type: "CHAT_MESSAGE",
        data: { ...data, received: chatReceivedToken({ circleId: careCircle._id, userId: user, chat, chatId, messageId: message._id, upTo: message.createdAt }) },
      }))
    );
  } catch (error) {
    console.error("Notification failed: CHAT_MESSAGE", error.name);
  }
};

const callData = ({ careCircle, actor, call }) => ({
  actorName: actor?.name,
  personId: actor ? String(actor._id) : null,
  patientName: careCircle.careRecipient?.fullName || careCircle.name,
  callId: String(call._id),
  video: call.video,
  everyone: call.everyone,
});

/** Lets the phones ring (modules/sos-alarm in the app). Only a push: an entry comes when the call was missed. */
const notifyCall = async ({ careCircle, actor, call, userIds, seconds }) => {
  try {
    const data = callData({ careCircle, actor, call });
    await sendPush(
      userIds.map((user) => ({ user, careCircle: careCircle._id, type: "CALL", data: { ...data, seconds, slip: callToken({ callId: call._id, userId: user }) } }))
    );
  } catch (error) {
    console.error("Notification failed: CALL", error.name);
  }
};

/** Stops the ringing and leaves "Missed call", on the phone and behind the bell. */
const notifyCallMissed = ({ careCircle, actor, call, userIds }) =>
  notifyUsers({ userIds, careCircle, actor, type: "CALL_MISSED", data: callData({ careCircle, actor, call }) });

/** This person answered or declined: their other phones stop ringing, without a word. */
const notifyCallStopped = async ({ careCircle, call, userId }) => {
  try {
    await sendPush([{ user: userId, careCircle: careCircle._id, type: "CALL_STOPPED", data: callData({ careCircle, call }) }]);
  } catch (error) {
    console.error("Notification failed: CALL_STOPPED", error.name);
  }
};

/** Family, caretakers and helpers. */
const CARERS = { $nin: [CAREOS_ROLES.CARE_RECEIVER, CAREOS_ROLES.PAID_DOCTOR] };
/** Doctor visits: the patient too, because they may go alone. */
const CARERS_AND_PATIENT = { $ne: CAREOS_ROLES.PAID_DOCTOR };

/**
 * For scheduled jobs: tells `who` (not the patient or doctor, unless asked) and returns how many people
 * were told. Safe to repeat: each person gets one entry per `key`.
 */
const notifyOnce = async ({ careCircle, type, key, data, who = CARERS }) => {
  const userIds = await activeMemberIds(careCircle._id, who);
  const entries = userIds.map((user) => ({
    user,
    careCircle: careCircle._id,
    type,
    dedupeKey: `${key}|${user}`,
    data: {
      patientName: careCircle.careRecipient?.fullName || careCircle.name,
      ...data,
    },
  }));
  const saved = await Notification.insertMany(entries, { ordered: false }).catch((error) => {
    if (error.code === 11000) return error.insertedDocs || []; // the others were told before
    throw error;
  });
  if (saved.length) await sendPush(saved).catch((error) => console.error("Push failed:", type, error.name));
  return saved.length;
};

/** The medicines of one time are not marked as given. `key` names the dose time. */
const notifyDoseMissed = ({ careCircle, key, time, medicines }) =>
  notifyOnce({ careCircle, type: "DOSE_MISSED", key, data: { time, medicines: medicines.join(", ") } });

/** These medicines are finishing or have finished. */
const notifyLowStock = ({ careCircle, key, medicines }) =>
  notifyOnce({ careCircle, type: "STOCK_LOW", key, data: { medicines: medicines.map(medicineLabel).join(", ") } });

/** A visit today or tomorrow. A visit moved to another day is announced again. */
const notifyVisitSoon = ({ careCircle, visit, when }) =>
  notifyOnce({
    careCircle,
    type: "VISIT_SOON",
    who: CARERS_AND_PATIENT,
    key: `visit|${visit._id}|${visit.date}|${when}`,
    data: { visitId: visit._id.toString(), actorName: visit.doctorName, date: visit.date, time: visit.time, when },
  });

/** Ask the visit's doctor to answer (new or changed visit), or tell them the family cancelled it. */
const notifyVisitRequest = ({ careCircle, actor, visit, cancelled = false }) =>
  notifyUsers({
    userIds: [visit.doctor],
    careCircle,
    actor,
    type: "VISIT_REQUEST",
    data: { visitId: visit._id.toString(), date: visit.date, time: visit.time, answer: cancelled ? "CANCELLED" : null },
  });

/** The doctor accepted, moved or cancelled: tell the family, caretakers, helpers and the patient (not other doctors). */
const notifyVisitReply = async ({ careCircle, actor, visit, answer }) => {
  try {
    const userIds = await activeMemberIds(careCircle._id, CARERS_AND_PATIENT);
    await notifyUsers({
      userIds,
      careCircle,
      actor,
      type: "VISIT_REPLY",
      data: { visitId: visit._id.toString(), date: visit.date, time: visit.time, answer },
    });
  } catch (error) {
    console.error("Notification failed: VISIT_REPLY", error.name);
  }
};

const activeMemberIds = async (circleId, roleFilter) => {
  const members = await CareCircleMember.find({
    careCircle: circleId,
    membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
    role: roleFilter,
  }).select("user");
  return members.map((m) => m.user);
};

/** Everyone who looks after the patient. The patient is left out so health alerts do not worry them. */
const notifyCarers = async (event) => {
  try {
    const userIds = await activeMemberIds(event.careCircle._id, { $ne: CAREOS_ROLES.CARE_RECEIVER });
    await notifyUsers({ ...event, userIds });
  } catch (error) {
    console.error("Notification failed:", event.type, error.name);
  }
};

const notifyCaretakers = async (event) => {
  try {
    const userIds = await activeMemberIds(event.careCircle._id, { $in: [...CARETAKER_ROLES] });
    await notifyUsers({ ...event, userIds });
  } catch (error) {
    console.error("Notification failed:", event.type, error.name);
  }
};

/** A new expense: the family and the patient, never helpers and doctors. Money given back: only the two people. */
const notifyExpense = async ({ careCircle, actor, entry, payerName, receiverName }) => {
  try {
    const family = (await activeMemberIds(careCircle._id, { $in: [...FAMILY_ROLES] })).map(String);
    const two = [entry.paidBy, ...entry.splitBetween].map(String);
    await notifyUsers({
      userIds: receiverName ? family.filter((id) => two.includes(id)) : family,
      careCircle,
      actor,
      type: "EXPENSE_ADDED",
      data: { expenseId: String(entry._id), amount: entry.amount, category: entry.category, date: entry.date, payerName, receiverName },
    });
  } catch (error) {
    console.error("Notification failed: EXPENSE_ADDED", error.name);
  }
};

/** The patient tapped "I am OK today" or one of the other messages: family, caretakers and helpers. */
const notifyCheckIn = async ({ careCircle, actor, feeling }) => {
  try {
    await notifyUsers({ userIds: await activeMemberIds(careCircle._id, CARERS), careCircle, actor, type: "CHECK_IN", data: { feeling } });
  } catch (error) {
    console.error("Notification failed: CHECK_IN", error.name);
  }
};

/** Nothing from the patient by the family's time. */
const notifyCheckInMissed = ({ careCircle, date, time }) =>
  notifyOnce({ careCircle, type: "CHECK_IN_MISSED", key: `checkin|${careCircle._id}|${date}`, data: { date, time } });

/** A friendly nudge for the patient, before the family is told. */
const remindCheckIn = ({ careCircle, date, time }) =>
  notifyOnce({ careCircle, type: "CHECK_IN_REMINDER", who: CAREOS_ROLES.CARE_RECEIVER, key: `checkinReminder|${careCircle._id}|${date}`, data: { date, time } });

module.exports = {
  PUSH_TEXT,
  notifyCheckIn,
  notifyCheckInMissed,
  remindCheckIn,
  notifyExpense,
  medicineLabel,
  notifyDoseMissed,
  notifyLowStock,
  notifyVisitSoon,
  notifyVisitRequest,
  notifyVisitReply,
  notifyUsers,
  notifyChat,
  notifyCall,
  notifyCallMissed,
  notifyCallStopped,
  notifyCarers,
  notifyCaretakers,
};
