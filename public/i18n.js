// Optional Hindi interface. The official requisition sheet, station names and live railway data stay in English.
// Switching language reloads the page, so English is always the untouched original.
(() => {
  const KEY = 'rail-lang';
  const lang = (() => { try { return localStorage.getItem(KEY) || 'en'; } catch (e) { return 'en'; } })();
  const DICT = {
  "Request of": "अनुरोधकर्ता",
  "Train number / full name": "ट्रेन नंबर / पूरा नाम",
  "Journey dates": "यात्रा की तारीखें",
  "Edit separately": "अलग-अलग संपादित करें",
  "Use same value": "एक ही मान इस्तेमाल करें",
  "Originating date": "ट्रेन के प्रस्थान की तारीख",
  "Boarding date": "चढ़ने की तारीख",
  "Originating & boarding date": "प्रस्थान और चढ़ने की तारीख",
  "From station": "प्रस्थान स्टेशन",
  "Originating station": "ट्रेन का प्रारंभिक स्टेशन",
  "Boarding station": "चढ़ने का स्टेशन",
  "Originating & boarding station": "प्रारंभिक और चढ़ने का स्टेशन",
  "To station (code / full name)": "गंतव्य स्टेशन (कोड / पूरा नाम)",
  "No. of berths": "बर्थ की संख्या",
  "Travel class (code / full name)": "यात्रा श्रेणी (कोड / पूरा नाम)",
  "Name of passenger": "यात्री का नाम",
  "Mobile number of passenger": "यात्री का मोबाइल नंबर",
  "Signature": "हस्ताक्षर",
  "Name": "नाम",
  "Designation": "पदनाम",
  "Contact number (auto-off)": "संपर्क नंबर (स्वतः बंद)",
  "Mobile number": "मोबाइल नंबर",
  "Office address": "कार्यालय का पता",
  "This journey date has already passed.": "इस यात्रा की तारीख बीत चुकी है।",
  "The originating date has already passed.": "ट्रेन के प्रस्थान की तारीख बीत चुकी है।",
  "The boarding date cannot be before the originating date.": "चढ़ने की तारीख ट्रेन के प्रस्थान की तारीख से पहले नहीं हो सकती।",
  "Enter the date as DD-MM-YYYY.": "तारीख DD-MM-YYYY के रूप में लिखें।",
  "Enter a valid date.": "सही तारीख लिखें।",
  "This field is required.": "यह जानकारी भरना ज़रूरी है।",
  "PNR must be exactly 10 digits.": "PNR में ठीक 10 अंक होने चाहिए।",
  "Enter a valid 10-digit mobile number.": "सही 10 अंकों का मोबाइल नंबर लिखें।",
  "Enter a whole number from 1 to 99.": "1 से 99 तक की पूर्ण संख्या लिखें।",
  "Enter a valid train number, optionally followed by its name.": "सही ट्रेन नंबर लिखें। चाहें तो उसके बाद नाम भी लिखें।",
  "Use the station code or code and full name.": "स्टेशन का कोड या कोड और पूरा नाम लिखें।",
  "@Restore the value fetched from the PNR": "PNR से प्राप्त मान वापस लाएँ",
  "Filled with sample data because the server is in mock mode (USE_MOCK=true).": "सर्वर नमूना मोड में है, इसलिए नमूना जानकारी भरी गई है।",
  "Filled from PNR status. Add the passenger name and mobile number, then check everything.": "PNR की जानकारी भर दी गई है। यात्री का नाम और मोबाइल नंबर जोड़कर सभी जानकारी जाँचें।",
  "Loaded the details you saved for this PNR.": "इस PNR के लिए सहेजी गई जानकारी भर दी गई है।",
  "Filled from your earlier PNR status check. Add the passenger name and mobile number.": "पिछली PNR जाँच से जानकारी भर दी गई है। यात्री का नाम और मोबाइल नंबर जोड़ें।",
  "Could not determine the originating date from the train schedule.": "ट्रेन की समय-सारणी से प्रस्थान की तारीख पता नहीं चल सकी।",
  "Sample train data for local testing. This is not a live railway position.": "स्थानीय परीक्षण के लिए नमूना ट्रेन डेटा। यह वास्तविक लाइव स्थिति नहीं है।",
  "PNR (Passenger Name Record)": "PNR (यात्री नाम रिकॉर्ड)",
  "No saved PNRs yet. You can import a backup here.": "अभी कोई PNR सहेजा नहीं गया है। यहाँ बैकअप आयात कर सकते हैं।",
  "Confirmed.": "कन्फ़र्म।",
  "Could not connect. Check your internet and try again.": "कनेक्ट नहीं हो सका। इंटरनेट जाँचें और फिर कोशिश करें।",
  "Shown from a recent check (updates every 10 minutes).": "हाल की जाँच से दिखाया गया (हर 10 मिनट में अपडेट होता है)।",
  "Search a train by number or name and see where it is right now.": "ट्रेन का नंबर या नाम खोजें और देखें कि वह अभी कहाँ है।",
  "Booking, quota, and current status for each passenger": "हर यात्री की बुकिंग, कोटा और वर्तमान स्थिति",
  "Coach position": "कोच की स्थिति",
  "Cancelled at this station": "इस स्टेशन के लिए रद्द",
  "Station": "स्टेशन",
  "Train arrival": "ट्रेन के पहुँचने का समय",
  "Skip to train arrival": "ट्रेन के पहुँचने की जानकारी पर जाएँ",
  "Meeting a train": "ट्रेन पर किसी को लेने जाना",
  "Loading the train's position...": "ट्रेन की स्थिति लोड हो रही है...",
  "See the full route": "पूरा रास्ता देखें",
  "This train does not stop at the station in this link.": "इस लिंक वाले स्टेशन पर यह ट्रेन नहीं रुकती।",
  "Reaches": "पहुँचेगी:",
  "Reached": "पहुँच गई:",
  "Its arrival is not reported yet. It may be running later than shown.": "इसके पहुँचने की सूचना अभी नहीं आई है। यह दिखाए गए समय से देर से आ सकती है।",
  "The train has left this station.": "ट्रेन इस स्टेशन से जा चुकी है।",
  "Not shown yet": "अभी नहीं आया",
  "Could not update. Showing the last position.": "अपडेट नहीं हो सका। पिछली स्थिति दिखाई जा रही है।",
  "The train could not be looked up. Check your connection and try again.": "ट्रेन की जानकारी नहीं मिली। इंटरनेट जाँचें और फिर कोशिश करें।",
  "This link is not complete. Ask for it again.": "यह लिंक अधूरा है। इसे दोबारा मँगवाएँ।",
  "Share arrival": "पहुँचने का समय शेयर करें",
  "Send a link that shows when this train arrives. The PNR and names are not in it.": "ऐसा लिंक भेजें जो बताए कि यह ट्रेन कब पहुँचेगी। इसमें PNR और नाम नहीं होते।",
  "Station where you will be met": "जिस स्टेशन पर कोई लेने आएगा",
  "Include my coach": "मेरा कोच शामिल करें:",
  "Anyone with the link can see which train you are on and where you get off. Send it only to people you trust.": "जिसके पास लिंक होगा, वह देख सकेगा कि आप किस ट्रेन में हैं और कहाँ उतरेंगे। इसे केवल भरोसेमंद लोगों को भेजें।",
  "Send link": "लिंक भेजें",
  "Copy link": "लिंक कॉपी करें",
  "Close": "बंद करें",
  "Link copied.": "लिंक कॉपी हो गया।",
  "Could not copy. Press and hold the link below to copy it.": "कॉपी नहीं हो सका। नीचे दिए लिंक को दबाकर रखें और कॉपी करें।",
  "Could not make the arrival link. Please try again.": "लिंक नहीं बन सका। कृपया फिर कोशिश करें।",
  "Platform": "प्लेटफ़ॉर्म",
  "Wait around here for coach": "इसी के आसपास रुकें, आपका कोच:",
  "This platform is much longer than your train, so where it stops is uncertain. Watch the coach display.": "यह प्लेटफ़ॉर्म आपकी ट्रेन से काफ़ी लंबा है, इसलिए ट्रेन कहाँ रुकेगी यह पक्का नहीं है। कोच डिस्प्ले देखें।",
  "Guide me with GPS": "GPS से रास्ता दिखाएँ",
  "There is no map of this platform yet. When a train is standing on it, enter its number below and GPS can guide you.": "इस प्लेटफ़ॉर्म का नक्शा अभी नहीं है। जब इस पर कोई ट्रेन खड़ी हो, तो नीचे उसका नंबर डालें, फिर GPS रास्ता दिखा सकता है।",
  "Your platform is not announced yet. If you know it and a train is standing there, enter its number below and GPS can guide you.": "आपका प्लेटफ़ॉर्म अभी घोषित नहीं हुआ है। यदि आपको पता है और वहाँ कोई ट्रेन खड़ी है, तो नीचे उसका नंबर डालें, फिर GPS रास्ता दिखा सकता है।",
  "GPS cannot go by that train, because it is not clear which way it faces.": "GPS उस ट्रेन के हिसाब से रास्ता नहीं दिखा सकता, क्योंकि वह किस दिशा में खड़ी है यह साफ़ नहीं है।",
  "Stand beside any coach of this train, then tap its name:": "इस ट्रेन के किसी भी कोच के पास खड़े हों, फिर उसका नाम दबाएँ:",
  "Choose the coach again": "कोच दोबारा चुनें",
  "You have moved away from the platform. Go back, or choose the coach again.": "आप प्लेटफ़ॉर्म से दूर आ गए हैं। वापस जाएँ, या कोच दोबारा चुनें।",
  "The two trains differ in length, so where yours stops is uncertain. Watch the coach display.": "दोनों ट्रेनों की लंबाई अलग है, इसलिए आपकी ट्रेन कहाँ रुकेगी यह पक्का नहीं है। कोच डिस्प्ले देखें।",
  "Stop": "रोकें",
  "Platform map:": "प्लेटफ़ॉर्म का नक्शा:",
  "towards": "इस ओर:",
  "away from": "इससे दूर:",
  "Walk": "चलें",
  "GPS cannot guide you on this platform.": "इस प्लेटफ़ॉर्म पर GPS रास्ता नहीं दिखा सकता।",
  "Finding where you are...": "आपकी जगह खोजी जा रही है...",
  "Only a rough location is coming through. If this stays, allow the precise location for this site in your phone settings.": "सिर्फ़ अनुमानित लोकेशन मिल रही है। यदि ऐसा ही रहे, तो फ़ोन की सेटिंग में इस साइट के लिए सटीक (Precise) लोकेशन की अनुमति दें।",
  "Getting an exact position. This takes a few seconds...": "सटीक जगह पता की जा रही है। इसमें कुछ सेकंड लगते हैं...",
  "The GPS signal is weak. Move into the open.": "GPS सिग्नल कमज़ोर है। खुली जगह पर आएँ।",
  "You are not at the station yet. Distance to your platform:": "आप अभी स्टेशन पर नहीं हैं। आपके प्लेटफ़ॉर्म की दूरी:",
  "First go to platform": "पहले इस प्लेटफ़ॉर्म पर जाएँ:",
  "Wait here for coach": "यहीं रुकें, आपका कोच:",
  "The distance should go down as you walk. If it goes up, turn round.": "चलने पर दूरी घटनी चाहिए। बढ़े, तो वापस मुड़ें।",
  "Location is not allowed for this site. Turn it on in your browser's site settings.": "इस साइट के लिए लोकेशन की अनुमति नहीं है। ब्राउज़र की साइट सेटिंग में इसे चालू करें।",
  "Your position could not be found. Turn on location and move into the open.": "आपकी जगह नहीं मिली। लोकेशन चालू करें और खुली जगह पर आएँ।",
  "Your train has already left this station.": "आपकी ट्रेन इस स्टेशन से जा चुकी है।",
  "Near the front of the train": "ट्रेन में आगे की तरफ़",
  "Position from the front": "आगे से क्रम",
  "The front is the end towards": "ट्रेन का आगे का सिरा इस स्टेशन की ओर है:",
  "The front is the end away from": "ट्रेन का आगे का सिरा इस स्टेशन से दूर वाला है:",
  "then this many coaches towards the back of your train": "फिर अपनी ट्रेन के पीछे की ओर इतने कोच जाएँ",
  "then this many coaches towards the front of your train": "फिर अपनी ट्रेन के आगे की ओर इतने कोच जाएँ",
  "Stand beyond the front of that train": "उस ट्रेन के अगले सिरे से आगे खड़े हों",
  "Your platform has changed. Go to platform": "आपका प्लेटफ़ॉर्म बदल गया है। इस प्लेटफ़ॉर्म पर जाएँ:",
  "OK": "ठीक है",
  "Going by the train you entered": "आपकी डाली हुई ट्रेन के हिसाब से",
  "Going by the train due there before yours": "आपसे पहले वहाँ आने वाली ट्रेन के हिसाब से",
  "Going by the train standing there now": "वहाँ अभी खड़ी ट्रेन के हिसाब से",
  "The trains are the same length, so this should be close.": "दोनों ट्रेनें बराबर लंबी हैं, इसलिए यह जगह लगभग सही होनी चाहिए।",
  "That train's coach order is from": "उस ट्रेन का कोच क्रम इस तारीख का है:",
  "Your train's order for today is not out yet. This is from": "आपकी ट्रेन का आज का क्रम अभी नहीं आया है। यह इस तारीख का है:",
  "If the platform's coach display differs, trust the display.": "प्लेटफ़ॉर्म का कोच डिस्प्ले अलग हो, तो डिस्प्ले पर भरोसा करें।",
  "Check again within two hours of your train to see which coach to stand near.": "ट्रेन से दो घंटे पहले के भीतर दोबारा देखें कि किस कोच के पास खड़े हों।",
  "Near the middle of the train": "ट्रेन के बीच में",
  "Near the back of the train": "ट्रेन में पीछे की तरफ़",
  "Stand beyond the last coach of that train": "उस ट्रेन के आखिरी कोच से आगे खड़े हों",
  "Stand near coach": "इस कोच के पास खड़े हों",
  "If that train faces the other way, stand near coach": "यदि वह ट्रेन उलटी दिशा में है, तो इस कोच के पास खड़े हों",
  "That train cannot be used to find your spot. Check the number.": "उस ट्रेन से आपकी जगह नहीं बताई जा सकती। नंबर जाँच लें।",
  "See a train on your platform? Enter its number": "प्लेटफ़ॉर्म पर कोई ट्रेन खड़ी है? उसका नंबर डालें",
  "See the full coach order": "पूरा कोच क्रम देखें",
  "Show where to stand": "बताएँ कहाँ खड़े हों",
  "Enter the 5-digit train number.": "5 अंकों का ट्रेन नंबर डालें।",
  "That is your own train.": "यह आपकी ही ट्रेन है।",
  "@Train number": "ट्रेन नंबर",
  "Looking at the station board...": "स्टेशन बोर्ड देखा जा रहा है...",
  "Your train has reached this station.": "आपकी ट्रेन इस स्टेशन पर पहुँच चुकी है।",
  "Your platform": "आपका प्लेटफ़ॉर्म",
  "For your coach": "आपके कोच के लिए",
  "Deadlines": "समय-सीमाएँ",
  "Flat charge only, if cancelled before": "सिर्फ़ तय शुल्क कटेगा, यदि इससे पहले रद्द करें",
  "25% of the fare deducted, if cancelled before": "किराए का 25% कटेगा, यदि इससे पहले रद्द करें",
  "50% of the fare deducted, if cancelled before": "किराए का 50% कटेगा, यदि इससे पहले रद्द करें",
  "After the last time above, there is no refund.": "ऊपर दिए आखिरी समय के बाद कोई रिफ़ंड नहीं मिलेगा।",
  "Less than 8 hours to departure: cancelling now gives no refund.": "रवानगी में 8 घंटे से कम बचे हैं: अब रद्द करने पर कोई रिफ़ंड नहीं मिलेगा।",
  "Chart usually made between": "चार्ट आम तौर पर इस बीच बनता है",
  "Send the emergency quota request by (South Central Railway)": "आपातकालीन कोटा अनुरोध इस समय तक भेजें (दक्षिण मध्य रेलवे)",
  "If that day is a Sunday or holiday, send it earlier.": "यदि उस दिन रविवार या छुट्टी हो, तो पहले भेजें।",
  "The emergency quota cut-off time has passed.": "आपातकालीन कोटा भेजने का समय निकल चुका है।",
  "Emergency quota: ask the quota office for its cut-off time.": "आपातकालीन कोटा: आखिरी समय कोटा कार्यालय से पूछें।",
  "Times come from the timetable and can change. Tatkal tickets have different refund rules.": "समय टाइम-टेबल से लिए गए हैं और बदल सकते हैं। तत्काल टिकट के रिफ़ंड नियम अलग हैं।",
  "Official summary of refund rules": "रिफ़ंड नियमों का आधिकारिक सार",
  "Open the quota form": "कोटा फ़ॉर्म खोलें",
  "Where to stand": "कहाँ खड़े हों",
  "Coach": "कोच",
  "Coach order at your station. It can change, so check the platform display.": "आपके स्टेशन पर कोच का क्रम। यह बदल सकता है, इसलिए प्लेटफ़ॉर्म का डिस्प्ले देखें।",
  "Coach order is not available for this station.": "इस स्टेशन के लिए कोच का क्रम उपलब्ध नहीं है।",
  "Your coach is shown once a seat is confirmed or RAC.": "सीट कन्फ़र्म या RAC होने पर आपका कोच दिखेगा।",
  "Coach order appears on the day of travel.": "कोच का क्रम यात्रा के दिन दिखता है।",
  "Loading coach order...": "कोच का क्रम आ रहा है...",
  "Waiting status": "प्रतीक्षा स्थिति",
  "On iPhone: open in Safari, tap Share, then Add to Home Screen.": "iPhone पर: Safari में खोलें, Share दबाएँ, फिर Add to Home Screen चुनें।",
  "PNR status help": "PNR स्थिति सहायता",
  "Train running status help": "ट्रेन की चालू स्थिति सहायता",
  "How do I check my PNR status?": "मैं अपनी PNR स्थिति कैसे देखूँ?",
  "Type the 10-digit PNR number printed on your ticket or booking SMS and press Check status. It is free and needs no sign-up.": "अपने टिकट या बुकिंग SMS पर लिखा 10 अंकों का PNR नंबर लिखें और स्थिति जाँचें दबाएँ। यह मुफ़्त है और साइन-अप की ज़रूरत नहीं है।",
  "What do CNF, RAC and WL mean?": "CNF, RAC और WL का क्या मतलब है?",
  "CNF means your seat or berth is confirmed. RAC means you can travel but may share a berth. WL means you are still on the waiting list.": "CNF का मतलब है कि आपकी सीट या बर्थ पक्की है। RAC का मतलब है कि आप यात्रा कर सकते हैं पर बर्थ साझा करनी पड़ सकती है। WL का मतलब है कि आप अभी प्रतीक्षा सूची में हैं।",
  "When should I check again?": "दोबारा कब जाँचें?",
  "Status can change until the chart is prepared before departure. Check once more before you leave for the station.": "रवानगी से पहले चार्ट बनने तक स्थिति बदल सकती है। स्टेशन के लिए निकलने से पहले एक बार और जाँच लें।",
  "How do I track a train?": "ट्रेन को कैसे ट्रैक करें?",
  "Type the train number or name and pick the train from the list. The current position appears without entering a date.": "ट्रेन नंबर या नाम लिखें और सूची से ट्रेन चुनें। तारीख डाले बिना ही मौजूदा स्थिति दिख जाती है।",
  "What does the running status show?": "चालू स्थिति में क्या दिखता है?",
  "It shows the last station passed, any delay, the distance covered, and upcoming stations with expected times and platform numbers when available.": "इसमें पिछला पार किया गया स्टेशन, देरी, तय की गई दूरी और आगे के स्टेशन अनुमानित समय और उपलब्ध होने पर प्लेटफ़ॉर्म नंबर के साथ दिखते हैं।",
  "Can I check an earlier or later day?": "क्या पहले या बाद का दिन देख सकते हैं?",
  "Yes. Open Check another day and choose the date the train started its journey.": "हाँ। किसी और दिन की जाँच करें खोलें और वह तारीख चुनें जिस दिन ट्रेन ने यात्रा शुरू की थी।",
  "Where is my train right now": "मेरी ट्रेन अभी कहाँ है",
  "Search any train by number or name to see where it is, how far it has come and which stations are next.": "ट्रेन नंबर या नाम से खोजें और देखें कि वह कहाँ है, कितनी दूर आ चुकी है और अगले स्टेशन कौन से हैं।",
  "Search train no. or name...": "ट्रेन नंबर या नाम खोजें...",
  "Check another day": "किसी और दिन की जाँच करें",
  "Distance covered": "तय की गई दूरी",
  "Train positions come from NTES and may be delayed by a few minutes. Confirm time-sensitive information with official railway channels.": "ट्रेन की स्थिति NTES से आती है और कुछ मिनट देर से हो सकती है। समय-संवेदनशील जानकारी की पुष्टि आधिकारिक रेलवे माध्यमों से करें।",
  "Search any train by number or name and see where it is right now.": "ट्रेन को नंबर या नाम से खोजें और देखें कि वह अभी कहाँ है।",
  "Track": "ट्रैक",
  "Skip to PNR lookup": "PNR खोज पर जाएँ",
  "Skip to requisition form": "अनुरोध फ़ॉर्म पर जाएँ",
  "Skip to train tracking": "ट्रेन ट्रैकिंग पर जाएँ",
  "PNR, form & track train": "PNR, फ़ॉर्म और ट्रेन ट्रैक",
  "Pages": "पृष्ठ",
  "Open emergency quota requisition form": "आपातकालीन कोटा अनुरोध फ़ॉर्म खोलें",
  "Emergency quota form": "आपातकालीन कोटा फ़ॉर्म",
  "PNR status": "PNR स्थिति",
  "Track train": "ट्रेन ट्रैक करें",
  "Privacy policy": "गोपनीयता नीति",
  "Install app": "ऐप इंस्टॉल करें",
  "Install from your browser menu or choose Add to Home Screen.": "ब्राउज़र मेनू से इंस्टॉल करें या ‘होम स्क्रीन पर जोड़ें’ चुनें।",
  "Railway enquiry made simple": "रेल पूछताछ, आसान",
  "Status": "स्थिति",
  "Enter a 10-digit PNR for booking status, or a train number to see where it is running now.": "बुकिंग स्थिति के लिए 10 अंकों का PNR डालें, या ट्रेन अभी कहाँ चल रही है यह देखने के लिए ट्रेन नंबर डालें।",
  "Favourite trains": "पसंदीदा ट्रेनें",
  "Favourites": "पसंदीदा",
  "Saved trains": "सहेजी गई ट्रेनें",
  "Upcoming stations": "आने वाले स्टेशन",
  "This train has reached its last station.": "यह ट्रेन अपने अंतिम स्टेशन पर पहुँच चुकी है।",
  "Recent search": "हाल की खोज",
  "Train number or name": "ट्रेन नंबर या नाम",
  "All confirmed": "सभी कन्फ़र्म",
  "Saved": "सहेजा गया",
  "Check all upcoming": "आने वाली सभी जाँचें",
  "Journey date not known": "यात्रा की तारीख पता नहीं",
  "Quota form made": "कोटा फ़ॉर्म बनाया गया:",
  "Quota form filled": "कोटा फ़ॉर्म भरा हुआ है",
  "Status changed": "स्थिति बदली है",
  "Confirmed in HO quota": "HO कोटा में कन्फ़र्म",
  "In HO quota, not confirmed yet": "HO कोटा में, अभी कन्फ़र्म नहीं",
  "Saved PNRs": "सहेजे गए PNR",
  "Export": "निर्यात",
  "Import": "आयात",
  "Clear all": "सब हटाएँ",
  "Saved PNRs and status history stay in this browser. Export files may include requisition form details.": "सहेजे गए PNR और स्थिति का इतिहास इसी ब्राउज़र में रहते हैं। निर्यात फ़ाइल में अनुरोध फ़ॉर्म का विवरण भी हो सकता है।",
  "Check status": "स्थिति देखें",
  "Copy or share the message": "संदेश कॉपी या शेयर करें",
  "PNR is found and fetched": "PNR मिलता है और विवरण आता है",
  "Quota form is filled": "कोटा फ़ॉर्म भर जाता है",
  "Check any PNR in seconds": "किसी भी PNR को सेकंडों में जाँचें",
  "Type your 10-digit PNR, or tap the paste icon to pick it out of a copied WhatsApp message.": "अपना 10 अंकों का PNR लिखें, या कॉपी किए गए WhatsApp संदेश से PNR निकालने के लिए पेस्ट आइकन दबाएँ।",
  "Passenger name": "यात्री का नाम",
  "Mobile number": "मोबाइल नंबर",
  "Refresh status": "स्थिति ताज़ा करें",
  "Alert me while this page is open": "यह पेज खुला रहने तक सूचना दें",
  "Cabin or coupe is worked out from published First AC layouts. Check the letter on the compartment door.": "केबिन या कूपे की जानकारी फ़र्स्ट AC के प्रकाशित नक्शों से निकाली गई है। कम्पार्टमेंट के दरवाज़े पर लिखा अक्षर देख लें।",
  "Released from this PNR, usually because the passenger was moved to a new one.": "इस PNR से हटाया गया, आमतौर पर इसलिए कि यात्री को नए PNR में भेज दिया गया है।",
  "1 passenger was released from this PNR": "1 यात्री को इस PNR से हटाया गया",
  "1 passenger was moved to a new PNR": "1 यात्री को नए PNR में भेजा गया",
  "The railway has given a new PNR for this ticket": "रेलवे ने इस टिकट के लिए नया PNR दिया है",
  "The railway has not given a new PNR for them. Check your SMS messages, or ask at the ticket office or on 139.": "रेलवे ने उनके लिए नया PNR नहीं दिया है। अपने SMS देखें, या टिकट काउंटर या 139 पर पूछें।",
  "Loading its status...": "इसकी स्थिति लोड हो रही है...",
  "Open this PNR": "यह PNR खोलें",
  "Its status could not be loaded now. Open it to try again.": "इसकी स्थिति अभी लोड नहीं हो सकी। दोबारा कोशिश के लिए इसे खोलें।",
  "The railway does not give names here, so make sure it is the right passenger. They travel on the new PNR.": "रेलवे यहाँ नाम नहीं देता, इसलिए देख लें कि यात्री सही है। उन्हें नए PNR पर यात्रा करनी है।",
  "Confirmed": "कन्फ़र्म",
  "Waitlisted. The ticket is not yet confirmed; check its current status before travel.": "प्रतीक्षा सूची। टिकट अभी कन्फ़र्म नहीं है; यात्रा से पहले वर्तमान स्थिति देखें।",
  "What do you": "आपको क्या",
  "need?": "चाहिए?",
  "See whether the ticket is confirmed, the coach and the berth.": "देखें कि टिकट कन्फ़र्म है या नहीं, साथ में कोच और बर्थ।",
  "Quota form": "कोटा फ़ॉर्म",
  "Fill the emergency quota form from this ticket.": "इस टिकट से आपातकालीन कोटा फ़ॉर्म भरें।",
  "Nothing was received. Share the ticket again, or open a page below.": "कुछ प्राप्त नहीं हुआ। टिकट दोबारा शेयर करें, या नीचे से पेज खोलें।",
  "This form is only for those still on this PNR.": "यह फ़ॉर्म केवल उनके लिए है जो इस PNR पर बचे हैं।",
  "Nobody is left on this PNR. Use the new PNR for the form.": "इस PNR पर कोई यात्री नहीं बचा। फ़ॉर्म के लिए नया PNR इस्तेमाल करें।",
  "Nobody is left on this PNR.": "इस PNR पर कोई यात्री नहीं बचा।",
  "Use the new PNR": "नया PNR इस्तेमाल करें",
  "Turn off alerts": "सूचना बंद करें",
  "Get an alert when the status changes": "स्थिति बदलने पर सूचना पाएँ",
  "It reaches this phone even when the app is closed or the phone is locked, usually within 30 minutes of a change.": "ऐप बंद या फ़ोन लॉक होने पर भी सूचना इस फ़ोन पर आएगी, आमतौर पर बदलाव के 30 मिनट के अंदर।",
  "Alerts are on": "सूचनाएँ चालू हैं",
  "Every upcoming PNR you check on this phone is watched, even when the app is closed.": "इस फ़ोन पर जाँचे गए हर आने वाले PNR पर नज़र रखी जाती है, ऐप बंद होने पर भी।",
  "This journey is over, so this PNR is not being watched.": "यह यात्रा पूरी हो चुकी है, इसलिए इस PNR पर नज़र नहीं रखी जा रही।",
  "This PNR is not being watched, because the alert list is full.": "सूचना सूची भर चुकी है, इसलिए इस PNR पर नज़र नहीं रखी जा रही।",
  "The PNR and its status are kept encrypted on our server, without names, and deleted automatically when the journey is over.": "PNR और उसकी स्थिति हमारे सर्वर पर एन्क्रिप्ट करके रखी जाती है, नाम के बिना, और यात्रा पूरी होने पर अपने-आप हटा दी जाती है।",
  "Turn on alerts": "सूचना चालू करें",
  "Alerts are on for your upcoming PNRs.": "आपके आने वाले PNR के लिए सूचनाएँ चालू हैं।",
  "Alerts are on, but the list is full, so some PNRs are not watched.": "सूचनाएँ चालू हैं, लेकिन सूची भर चुकी है, इसलिए कुछ PNR पर नज़र नहीं रखी जा रही।",
  "Alerts are off, and your PNRs are deleted from the server.": "सूचनाएँ बंद हैं और आपके PNR सर्वर से हटा दिए गए हैं।",
  "Allow notifications for this app in your phone settings, then try again.": "फ़ोन की सेटिंग में इस ऐप की सूचनाओं की अनुमति दें, फिर दोबारा कोशिश करें।",
  "Alerts could not be updated. Please try again.": "सूचनाएँ अपडेट नहीं हो सकीं। कृपया दोबारा कोशिश करें।",
  "Alerts are not available right now.": "सूचनाएँ अभी उपलब्ध नहीं हैं।",
  "Copy journey summary": "यात्रा सारांश कॉपी करें",
  "Share": "शेयर करें",
  "Share as image": "इमेज के रूप में शेयर करें",
  "Auto-refresh every 5 min": "हर 5 मिनट में अपने-आप ताज़ा करें",
  "Copy PNR link": "PNR लिंक कॉपी करें",
  "Download status image": "स्थिति की इमेज डाउनलोड करें",
  "Date of journey": "यात्रा की तारीख",
  "Class": "श्रेणी",
  "Boarding": "चढ़ने का स्टेशन",
  "Journey and ticket timeline": "यात्रा और टिकट की समय-रेखा",
  "Journey date": "यात्रा की तारीख",
  "Booking status": "बुकिंग स्थिति",
  "Current status": "वर्तमान स्थिति",
  "Chart status": "चार्ट स्थिति",
  "HO quota confirmation": "HO कोटा पुष्टि",
  "Quota": "कोटा",
  "Understand ticket status codes": "टिकट स्थिति कोड समझें",
  "Saved status history": "सहेजा गया स्थिति इतिहास",
  "Chart Not Prepared": "चार्ट तैयार नहीं",
  "Chart Prepared": "चार्ट तैयार",
  "Confirmed. Coach and berth details may appear after chart preparation.": "कन्फ़र्म। चार्ट बनने के बाद कोच और बर्थ का विवरण दिख सकता है।",
  "Reservation Against Cancellation. Travel is permitted; berth allocation may change.": "रद्दीकरण के विरुद्ध आरक्षण। यात्रा की अनुमति है; बर्थ बदल सकती है।",
  "Waitlisted. The ticket is not yet confirmed; check the current status before travel.": "प्रतीक्षा सूची। टिकट अभी कन्फ़र्म नहीं है; यात्रा से पहले वर्तमान स्थिति देखें।",
  "General Wait List.": "सामान्य प्रतीक्षा सूची।",
  "Remote Location Wait List.": "दूरस्थ स्थान प्रतीक्षा सूची।",
  "Pooled Quota Wait List.": "पूल्ड कोटा प्रतीक्षा सूची।",
  "Tatkal Quota Wait List.": "तत्काल कोटा प्रतीक्षा सूची।",
  "Cancelled or modified passenger entry.": "रद्द या बदली गई यात्री प्रविष्टि।",
  "Meanings are general; use the live railway enquiry for the authoritative status.": "अर्थ सामान्य हैं; आधिकारिक स्थिति के लिए लाइव रेलवे पूछताछ देखें।",
  "More from Rail Journey": "Rail Journey में और",
  "Plan the rest of your journey": "अपनी बाकी यात्रा की योजना बनाएँ",
  "Open track train →": "ट्रेन ट्रैक खोलें →",
  "Fill the NS 871(A) requisition and download it as an image.": "NS 871(A) अनुरोध भरें और इमेज के रूप में डाउनलोड करें।",
  "Open the form →": "फ़ॉर्म खोलें →",
  "Rail Journey is an independent railway enquiry utility. It is not an official Indian Railways or IRCTC app.": "Rail Journey एक स्वतंत्र रेल पूछताछ सेवा है। यह भारतीय रेल या IRCTC का आधिकारिक ऐप नहीं है।",
  "· Independent utility, not an official Indian Railways app": "· स्वतंत्र सेवा, भारतीय रेल का आधिकारिक ऐप नहीं",
  "Form": "फ़ॉर्म",
  "Back to PNR status": "PNR स्थिति पर वापस",
  "Journey": "यात्रा",
  "Passenger": "यात्री",
  "Signature": "हस्ताक्षर",
  "Review": "समीक्षा",
  "No PNR could be read. Type it from your picture below.": "PNR पढ़ा नहीं जा सका। नीचे अपनी तस्वीर देखकर टाइप करें।",
  "Reading online. The picture is sent to OCR.space or Microsoft Azure…": "ऑनलाइन पढ़ा जा रहा है। तस्वीर OCR.space या Microsoft Azure को भेजी जा रही है…",
  "Checking the number against its booking…": "नंबर का बुकिंग से मिलान किया जा रहा है…",
  "Is this the PNR on your picture? Compare every digit, then tap the number.": "क्या आपकी तस्वीर पर यही PNR है? हर अंक मिलाएँ, फिर नंबर पर टैप करें।",
  "This file could not be opened. Take a screenshot of it and share that instead.": "यह फ़ाइल नहीं खुल सकी। इसका स्क्रीनशॉट लेकर वह शेयर करें।",
  "Online reading has reached its limit for today. Type the PNR from your picture.": "ऑनलाइन पढ़ने की आज की सीमा पूरी हो गई है। अपनी तस्वीर देखकर PNR टाइप करें।",
  "Online reading is busy right now. Try again, or type the PNR from your picture.": "ऑनलाइन रीडर अभी व्यस्त है। फिर कोशिश करें, या अपनी तस्वीर देखकर PNR टाइप करें।",
  "Try again": "फिर कोशिश करें",
  "Turn picture": "तस्वीर घुमाएँ",
  "Paste copied WhatsApp message": "कॉपी किया WhatsApp संदेश पेस्ट करें",
  "Copy the message in WhatsApp, then tap here to fill the form from its PNR.": "WhatsApp में संदेश कॉपी करें, फिर यहाँ दबाएँ ताकि PNR से फ़ॉर्म भर जाए।",
  "Fetch details": "विवरण लाएँ",
  "From PNR": "PNR से",
  "Edited": "बदला हुआ",
  "Undo": "वापस",
  "Preview": "पूर्वावलोकन",
  "Train": "ट्रेन",
  "From": "से",
  "To": "तक",
  "Berths": "बर्थ",
  "Mobile": "मोबाइल",
  "Back": "पीछे",
  "Next": "आगे",
  "Share image": "इमेज शेयर करें",
  "Download image": "इमेज डाउनलोड करें",
  "Save as PDF": "PDF के रूप में सहेजें",
  "Clear form": "फ़ॉर्म साफ़ करें",
  "Saved PNR history, signer name, and your signature stay in this browser only. Unsaved form entries are cleared when you reopen the page; signer details and the signature remain when you clear the form.": "सहेजा गया PNR इतिहास, हस्ताक्षरकर्ता का नाम और आपका हस्ताक्षर केवल इसी ब्राउज़र में रहते हैं। पेज दोबारा खोलने पर बिना सहेजी प्रविष्टियाँ हट जाती हैं; फ़ॉर्म साफ़ करने पर भी हस्ताक्षरकर्ता का विवरण और हस्ताक्षर बने रहते हैं।",
  "Add signature": "हस्ताक्षर जोड़ें",
  "Draw": "बनाएँ",
  "Upload": "अपलोड करें",
  "Clear": "साफ़ करें",
  "Cancel": "रद्द करें",
  "Use this signature": "यह हस्ताक्षर उपयोग करें",
  "Change": "बदलें",
  "Remove": "हटाएँ",
  "Saved signatures": "सहेजे गए हस्ताक्षर",
  "Choose a signature image": "हस्ताक्षर की इमेज चुनें",
  "Remove white background": "सफ़ेद पृष्ठभूमि हटाएँ",
  "Use a photo or scan of your signature on plain paper.": "सादे कागज़ पर किए अपने हस्ताक्षर की फ़ोटो या स्कैन उपयोग करें।",
  "Sign with a mouse, touch, or keyboard. Focus the canvas, press Space to lower or lift the pen, and use the arrow keys to move or draw. Hold Shift to move farther.": "माउस, टच या कीबोर्ड से हस्ताक्षर करें। कैनवास पर फ़ोकस करें, पेन उतारने या उठाने के लिए स्पेस दबाएँ, और चलाने या बनाने के लिए तीर कुंजियाँ इस्तेमाल करें। दूर ले जाने के लिए Shift दबाए रखें।",
  "Start with the PNR": "PNR से शुरू करें",
  "Check the journey": "यात्रा जाँचें",
  "Passenger details": "यात्री का विवरण",
  "Sign the request": "अनुरोध पर हस्ताक्षर करें",
  "Review and share": "समीक्षा करें और शेयर करें",
  "Live": "लाइव",
  "Check where your train is running right now and see its route.": "देखें कि आपकी ट्रेन अभी कहाँ चल रही है और उसका रूट।",
  "About live data": "लाइव डेटा के बारे में",
  "Live enquiries use the NTES service through this app's backend. Results can be delayed, incomplete, or unavailable. Confirm time-sensitive information with official railway channels.": "लाइव पूछताछ इस ऐप के बैकएंड के ज़रिए NTES सेवा का उपयोग करती है। नतीजे देर से, अधूरे या अनुपलब्ध हो सकते हैं। समय-संवेदनशील जानकारी की पुष्टि आधिकारिक रेलवे माध्यमों से करें।",
  "Copy visible results": "दिख रहे नतीजे कॉपी करें",
  "Yesterday": "बीता कल",
  "Today": "आज",
  "Tomorrow": "आने वाला कल",
  "Recent": "हाल के",
  "Data marked as dynamic is subject to change. Confirm time-sensitive information with official railway channels.": "‘डायनामिक’ चिह्नित डेटा बदल सकता है। समय-संवेदनशील जानकारी की पुष्टि आधिकारिक रेलवे माध्यमों से करें।",
  "Not started yet": "अभी शुरू नहीं हुई",
  "Running on time": "समय पर चल रही है",
  "Arrived on time": "समय पर पहुँची",
  "Arrived": "पहुँच गई",
  "Running, delay not reported": "चल रही है, देरी की जानकारी नहीं",
  "No live position for this date": "इस तारीख की लाइव स्थिति उपलब्ध नहीं",
  "Cancellation reported": "रद्द होने की सूचना",
  "NTES has no running details for this train on this date. Try another date above.": "NTES के पास इस तारीख के लिए इस ट्रेन की जानकारी नहीं है। ऊपर से दूसरी तारीख चुनें।",
  "Yet to start from its source": "अपने शुरुआती स्टेशन से अभी चली नहीं",
  "Start date": "शुरू होने की तारीख",
  "Refresh": "ताज़ा करें",
  "Arrival": "आगमन",
  "Departure": "प्रस्थान",
  "On Time": "समय पर",
  "Non-stopping": "बिना रुके",
  "Destination": "गंतव्य",
  "Current position": "वर्तमान स्थिति",
  "Live from NTES · may be delayed by a few minutes": "NTES से लाइव · कुछ मिनट की देरी संभव",
  "NTES data · may be delayed": "NTES डेटा · देरी संभव",
  "@Main navigation": "मुख्य नेविगेशन",
  "@Primary": "मुख्य",
  "@Form steps": "फ़ॉर्म के चरण",
  "@Switch to light theme": "हल्की थीम पर जाएँ",
  "@Switch to dark theme": "गहरी थीम पर जाएँ",
  "@PNR or train number": "PNR या ट्रेन नंबर",
  "@Search train no. or name...": "ट्रेन नंबर या नाम खोजें...",
  "@PNR number or train number": "PNR या ट्रेन नंबर",
  "@Paste PNR or WhatsApp message": "PNR या WhatsApp संदेश पेस्ट करें",
  "@Paste the message here": "संदेश यहाँ पेस्ट करें",
  "@Train No./Name": "ट्रेन नंबर/नाम",
  "@Saved PNR options": "सहेजे गए PNR के विकल्प",
  "@Close": "बंद करें",
  "@Favourite trains": "पसंदीदा ट्रेनें",
  "@Quick dates": "तेज़ तारीखें",
  "@Train tools": "ट्रेन के उपकरण",
  "@Train number or name": "ट्रेन नंबर या नाम",
  "Could not refresh the live position. Still showing the last one.": "लाइव स्थिति ताज़ा नहीं हो सकी। पिछली स्थिति दिखाई जा रही है।",
  "@Train suggestions": "ट्रेन के सुझाव",
  "@Saved trains": "सहेजी गई ट्रेनें"
};
  const STEPS = {"Start with the PNR": "PNR से शुरू करें", "Check the journey": "यात्रा जाँचें", "Passenger details": "यात्री का विवरण", "Sign the request": "अनुरोध पर हस्ताक्षर करें", "Review and share": "समीक्षा करें और शेयर करें"};
  const SKIP = '.sheet, #rows, .policy, canvas, script, style, code';

  function translateText(text) {
    const key = text.replace(/\s+/g, ' ').trim();
    if (!key) return null;
    if (DICT[key]) return DICT[key];
    let m;
    for (const prefix of [
      'Filled with sample data because the server is in mock mode (USE_MOCK=true).',
      'Filled from PNR status. Add the passenger name and mobile number, then check everything.',
      'Loaded the details you saved for this PNR.',
      'Filled from your earlier PNR status check. Add the passenger name and mobile number.',
    ]) {
      if (key.startsWith(prefix + ' ')) {
        const suffix = key.slice(prefix.length).trim();
        return DICT[prefix] + ' ' + (DICT[suffix] || suffix);
      }
    }
    if ((m = /^Step (\d) of 5: (.+)$/.exec(key))) return `चरण ${m[1]}/5: ${STEPS[m[2]] || m[2]}`;
    const SUMMARY = [
      [/^Your ticket is confirmed\.$/, () => 'आपका टिकट कन्फ़र्म है।'],
      [/^All (\d+) passengers are confirmed\.$/, x => `सभी ${x[1]} यात्री कन्फ़र्म हैं।`],
      [/^The chart is not prepared yet, so status can still change\.$/, () => 'चार्ट अभी नहीं बना है, इसलिए स्थिति बदल सकती है।'],
      [/^The chart is prepared, so changes are unlikely\.$/, () => 'चार्ट बन चुका है, इसलिए बदलाव की संभावना कम है।'],
      [/^Check again before you board\.$/, () => 'ट्रेन में चढ़ने से पहले फिर जाँच लें।'],
      [/^(\d+) of (\d+) passengers confirmed$/, x => `${x[2]} में से ${x[1]} यात्री कन्फ़र्म`],
      [/^(\d+) (?:is|are) RAC \(you may travel, berth not yet assigned\)$/, x => `${x[1]} RAC में (यात्रा कर सकते हैं, बर्थ अभी नहीं मिली)`],
      [/^(\d+) (?:is|are) waitlisted(?: \(best position (\d+)\))?$/, x => `${x[1]} प्रतीक्षा सूची में${x[2] ? ` (सबसे आगे ${x[2]} नंबर)` : ''}`],
      [/^(\d+) (?:is|are) cancelled$/, x => `${x[1]} रद्द`],
      [/^(\d+) (?:is|are) no longer on this PNR$/, x => `${x[1]} अब इस PNR पर नहीं`],
    ];
    const say = part => { for (const [pattern, words] of SUMMARY) { const x = pattern.exec(part); if (x) return words(x); } return null; };
    if (/^(?:Your ticket is|All \d+ passengers are|\d+ (?:of \d+ passengers confirmed|is|are)\b)/.test(key)) {
      const said = key.split(/(?<=\.) (?=[A-Z])/).map(sentence => {
        if (say(sentence)) return say(sentence);
        const bits = sentence.replace(/\.$/, '').split('; ').map(say);
        return bits.every(Boolean) ? `${bits.join('; ')}।` : null;
      });
      if (said.every(Boolean)) return said.join(' ');
    }
    if ((m = /^Passenger (\d+): ([A-Z0-9]+) quota \(not HO\)$/.exec(key))) return `यात्री ${m[1]}: ${m[2]} कोटा (HO नहीं)`;
    if (/(?:^| · )Passenger \d+: \S+(?: \(released from this PNR\))?(?: · |$)/.test(key)) {
      return key.replace(/^Chart Not Prepared/i, 'चार्ट नहीं बना').replace(/^Chart Prepared/i, 'चार्ट बन गया')
        .replace(/Passenger (\d+):/g, 'यात्री $1:').replace(/\(released from this PNR\)/g, '(इस PNR से हटाया गया)');
    }
    if ((m = /^PNR status loaded(?: for (.+))?\.$/.exec(key))) return `PNR की स्थिति आ गई${m[1] ? `: ${m[1]}` : ''}।`;
    if ((m = /^(\d+) km covered · (\d+) km to go · (\d+) km total$/.exec(key))) return `${m[1]} किमी तय · ${m[2]} किमी बाकी · कुल ${m[3]} किमी`;
    if ((m = /^Journey complete · (\d+) km$/.exec(key))) return `यात्रा पूरी · ${m[1]} किमी`;
    if ((m = /^Live: (.+)$/.exec(key))) return `लाइव: ${m[1]}`;
    if ((m = /^Coach classes: (.+)$/.exec(key))) return `कोच की श्रेणियाँ: ${m[1]}`;
    if ((m = /^(\d+) non-stopping stations? · current position here$/.exec(key))) return `${m[1]} बिना रुके निकलने वाले स्टेशन · ट्रेन अभी यहाँ है`;
    if ((m = /^(?:(\d+) h)? ?(?:(\d+) min)? ?late$/.exec(key)) && (m[1] || m[2])) return `${m[1] ? `${m[1]} घंटे ` : ''}${m[2] ? `${m[2]} मिनट ` : ''}देरी`;
    if ((m = /^(\d+) passengers?$/i.exec(key))) return `${m[1]} यात्री`;
    if ((m = /^(\d+) (confirmed|waitlisted|RAC|cancelled|released)$/i.exec(key))) {
      const word = { confirmed: 'कन्फ़र्म', waitlisted: 'प्रतीक्षा सूची में', rac: 'RAC', cancelled: 'रद्द', released: 'हटाए गए' }[m[2].toLowerCase()];
      return `${m[1]} ${word}`;
    }
    if ((m = /^(Running|Arrived) (?:(\d+) h)? ?(?:(\d+) min)? ?late$/.exec(key))) {
      const hours = m[2] ? `${m[2]} घंटे ` : '';
      const mins = m[3] ? `${m[3]} मिनट ` : '';
      return `${hours}${mins}${m[1] === 'Arrived' ? 'देरी से पहुँची' : 'देरी से चल रही है'}`;
    }
    if ((m = /^New PNR (\d{10})$/.exec(key))) return `नया PNR ${m[1]}`;
    if ((m = /^Class ([A-Z0-9]{2,3})$/.exec(key))) return `श्रेणी ${m[1]}`;
    if ((m = /^(\d+) passengers were (moved to a new|released from this) PNR$/.exec(key))) return m[2].startsWith('moved') ? `${m[1]} यात्रियों को नए PNR में भेजा गया` : `${m[1]} यात्रियों को इस PNR से हटाया गया`;
    if ((m = /^(\d+) (moved to a new|released from this) PNR$/.exec(key))) return m[2].startsWith('moved') ? `${m[1]} नए PNR में` : `${m[1]} इस PNR से हटाए गए`;
    if ((m = /^Passenger (\d+): (moved to a new|released from this) PNR$/.exec(key))) return m[2].startsWith('moved') ? `यात्री ${m[1]}: नए PNR में भेजा गया` : `यात्री ${m[1]}: इस PNR से हटाया गया`;
    if ((m = /^(Class|Train|Date|Boarding): (\S+) \(was (\S+)\)$/.exec(key))) return `${{ Class: 'श्रेणी', Train: 'ट्रेन', Date: 'तारीख', Boarding: 'चढ़ने का स्टेशन' }[m[1]]}: ${m[2]} (पहले ${m[3]})`;
    if ((m = /^PNR (\d{10}): (.+) · Class (\S+)$/.exec(key))) return `PNR ${m[1]}: ${m[2]} · श्रेणी ${m[3]}`;
    const KIND = { cabin: 'केबिन', coupe: 'कूपे' };
    if ((m = /^(Coupe|Cabin) ([A-H]) \((\d) berths\)$/.exec(key))) return `${KIND[m[1].toLowerCase()]} ${m[2]} (${m[3]} बर्थ)`;
    if ((m = /^Compartment ([A-H]): (cabin|coupe) \((\d) berths\) in newer coaches, (cabin|coupe) \((\d) berths\) in older ones$/.exec(key))) {
      return `कम्पार्टमेंट ${m[1]}: नए कोच में ${KIND[m[2]]} (${m[3]} बर्थ), पुराने कोच में ${KIND[m[4]]} (${m[5]} बर्थ)`;
    }
    if ((m = /^(\d+) files received$/.exec(key))) return `${m[1]} फ़ाइलें मिलीं`;
    if ((m = /^PNR (\d+) (was found|selected) and the form is filled below\. Check every field\.$/.exec(key))) return `PNR ${m[1]} ${m[2] === 'selected' ? 'चुना गया' : 'मिल गया'} और फ़ॉर्म नीचे भर दिया गया है। हर जानकारी जाँच लें।`;
    if ((m = /^PNR (\d+) (was found|selected) and its status is below\.$/.exec(key))) return `PNR ${m[1]} ${m[2] === 'selected' ? 'चुना गया' : 'मिल गया'}, उसकी स्थिति नीचे है।`;
    if ((m = /^PNR (\d+) was read, but its details could not be fetched\./.exec(key))) return `PNR ${m[1]} पढ़ लिया गया, पर विवरण नहीं मिल सका। PNR बॉक्स के नीचे का संदेश देखें।`;
    if ((m = /^Updated (.+)$/.exec(key))) return `अपडेट: ${m[1]}`;
    if ((m = /^Last updated: (.+)$/.exec(key))) return `अंतिम अपडेट: ${m[1]}`;
    if ((m = /^(\d+) non-stopping stations?$/.exec(key))) return `${m[1]} बिना रुके निकलने वाले स्टेशन`;
    if ((m = /^Journey in (\d+) days$/.exec(key))) return `यात्रा में ${m[1]} दिन बाकी`;
    if ((m = /^Journey was (\d+) days ago$/.exec(key))) return `यात्रा को ${m[1]} दिन हो चुके`;
    if (key === 'Journey is tomorrow') return 'यात्रा कल है';
    if (key === 'Journey is today') return 'यात्रा आज है';
    if (key === 'Journey was yesterday') return 'यात्रा बीते कल थी';
    if ((m = /^Passenger (\d+): quota information unavailable$/.exec(key))) return `यात्री ${m[1]}: कोटा की जानकारी उपलब्ध नहीं`;
    if ((m = /^Passenger (\d+): confirmed in HO quota$/.exec(key))) return `यात्री ${m[1]}: HO कोटा में कन्फ़र्म`;
    if ((m = /^Passenger (\d+): HO quota; current status (.+) \(not confirmed\)$/.exec(key))) return `यात्री ${m[1]}: HO कोटा; वर्तमान स्थिति ${m[2]} (कन्फ़र्म नहीं)`;
    if ((m = /^Passenger (\d+): HO quota; current status unavailable$/.exec(key))) return `यात्री ${m[1]}: HO कोटा; वर्तमान स्थिति उपलब्ध नहीं`;
    if ((m = /^Your position is exact to about (\d+) m\. Your train may stop up to about (\d+) m from this spot\.$/.exec(key))) return `आपकी जगह लगभग ${m[1]} मीटर तक सही है। ट्रेन इस जगह से लगभग ${m[2]} मीटर तक आगे-पीछे रुक सकती है।`;
    if ((m = /^The trains differ in length, so this could be about (\d+) coach(?:es)? off\.$/.exec(key))) return `दोनों ट्रेनों की लंबाई अलग है, इसलिए यह जगह लगभग ${m[1]} कोच आगे-पीछे हो सकती है।`;
    if ((m = /^Stop \((\d+) of (\d+)\)$/.exec(key))) return `रोकें (${m[2]} में से ${m[1]})`;
    if ((m = /^Past journeys \((\d+)\)$/.exec(key))) return `पुरानी यात्राएँ (${m[1]})`;
    if ((m = /^HO quota: (\d+) of (\d+) confirmed$/.exec(key))) return `HO कोटा: ${m[2]} में से ${m[1]} कन्फ़र्म`;
    if ((m = /^Checked (\d+) PNRs?\. (?:(\d+) changed|No changes)\.(?: (\d+) could not be checked\.)?( Too many lookups: wait a minute, then check again\.)?$/.exec(key))) {
      return `${m[1]} PNR जाँचे गए। ${m[2] ? `${m[2]} में बदलाव हुआ।` : 'कोई बदलाव नहीं।'}${m[3] ? ` ${m[3]} की जाँच नहीं हो सकी।` : ''}${m[4] ? ' बहुत ज़्यादा जाँचें हुईं: एक मिनट रुककर फिर जाँचें।' : ''}`;
    }
    if ((m = /^(\d+) days left$/.exec(key))) return `${m[1]} दिन बाकी`;
    if ((m = /^(\d+) h (\d+) min left$/.exec(key))) return `${m[1]} घंटे ${m[2]} मिनट बाकी`;
    if ((m = /^(\d+) min left$/.exec(key))) return `${m[1]} मिनट बाकी`;
    if ((m = /^Coach ([A-Z0-9, ]+\d)$/.exec(key))) return `कोच ${m[1]}`;
    if ((m = /^Platform (\S+)$/.exec(key))) return `प्लेटफ़ॉर्म ${m[1]}`;
    return null;
  }

  function translateNode(node) {
    if (node.nodeType === 3) {
      const parent = node.parentElement;
      if (!parent || (parent.closest(SKIP) && !parent.closest('[data-i18n-ui]'))) return;
      const result = translateText(node.textContent);
      if (result) node.textContent = node.textContent.replace(node.textContent.trim(), result);
      return;
    }
    if (node.nodeType !== 1 || node.matches(SKIP)
      || (node.closest(SKIP) && !node.closest('[data-i18n-ui]'))) return;
    ['placeholder', 'aria-label', 'title'].forEach(attribute => {
      const value = node.getAttribute(attribute);
      if (!value) return;
      const result = DICT['@' + value.trim()];
      if (result) node.setAttribute(attribute, result);
    });
    node.childNodes.forEach(translateNode);
  }

  function run(root) { translateNode(root); }

  document.addEventListener('DOMContentLoaded', () => {
    // Language switch lives next to the theme toggle.
    const nav = document.querySelector('.topnav');
    if (nav) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lang-toggle';
      button.textContent = lang === 'hi' ? 'EN' : 'हिं';
      button.setAttribute('aria-label', lang === 'hi' ? 'Switch to English' : 'हिन्दी में बदलें');
      button.addEventListener('click', () => {
        // Preserve unsaved form entries before the language reload.
        if (typeof window.saveRailFormForLanguageChange === 'function'
          && !window.saveRailFormForLanguageChange()) return;
        try { localStorage.setItem(KEY, lang === 'hi' ? 'en' : 'hi'); } catch (e) { /* optional */ }
        window.location.reload();
      });
      nav.appendChild(button);
    }
    if (lang !== 'hi') return;
    document.documentElement.lang = 'hi';
    run(document.body);
    // Screen-only controls inside the otherwise untranslated printed sheet.
    document.querySelectorAll('[data-i18n-ui]').forEach(run);
    let pending = [];
    let queued = false;
    new MutationObserver(records => {
      pending.push(...records);
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const batch = pending;
        pending = [];
        batch.forEach(record => {
          if (record.type === 'characterData') run(record.target);
          else record.addedNodes.forEach(node => run(node));
        });
      });
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
})();
