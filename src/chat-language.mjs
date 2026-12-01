import { parse } from '@subhesadek/avro-phonetic';
import Sanscript from '@indic-transliteration/sanscript';

const commonInput = {
  duta: 'দুইটা', duita: 'দুইটা', ta: 'টা', kon: 'কোন', pore: 'পরে',
  porashona: 'পড়াশোনা', chape: 'চাপে', ki: 'কি', korbo: 'করব',
  test: 'টেস্ট', exam: 'পরীক্ষা', deadline: 'ডেডলাইন',
  assignment: 'অ্যাসাইনমেন্ট', assignments: 'অ্যাসাইনমেন্ট',
  quiz: 'কুইজ', presentation: 'প্রেজেন্টেশন', project: 'প্রজেক্ট',
  compiler: 'কম্পাইলার', design: 'ডিজাইন', focus: 'ফোকাস', pressure: 'চাপ', time: 'সময়',
};

const commonOutput = {
  আমি: 'ami', আমার: 'amar', তুমি: 'tumi', তোমার: 'tomar', আপনি: 'apni', আপনার: 'apnar',
  ভাই: 'bhai', আগে: 'age', পরে: 'pore', আজকে: 'ajke', আজ: 'aj', কাল: 'kal',
  অনেক: 'onek', চাপ: 'chap', হচ্ছে: 'hochhe', লাগছে: 'lagchhe', এখন: 'ekhon',
  একটা: 'ekta', দুইটা: 'duita', ছোট: 'chhoto', কাজ: 'kaj', কাজটা: 'kajta',
  কাজগুলো: 'kajgulo', কাজে: 'kaje', যেটা: 'jeta', যেটার: 'jetar', সেটা: 'seta',
  তালিকা: 'talika', লেখো: 'lekho', লিখে: 'likhe', নাও: 'nao', করো: 'koro',
  করে: 'kore', করছ: 'korchho', করতে: 'korte', করব: 'korbo', হবে: 'hobe',
  শুরু: 'shuru', দিয়ে: 'diye', দিয়ে: 'diye', সময়: 'shomoy', সময়: 'shomoy',
  কোনটা: 'konta', কোন: 'kon', কী: 'ki', কি: 'ki', দেখো: 'dekho', পারো: 'paro',
  অ্যাসাইনমেন্ট: 'assignment', অ্যাসাইনমেন্টের: 'assignment-er', অ্যাসাইনমেন্টটা: 'assignment-ta',
  কাজটার: 'kajtar', তারপর: 'tarpor', অন্য: 'onno', যদি: 'jodi', মধ্যে: 'moddhe', কারণ: 'karon',
  ডেডলাইন: 'deadline', মিনিট: 'minute', কুইজ: 'quiz', বাকি: 'baki', করুন: 'korun',
  বুঝলেন: 'bujhlen', বাঁচাবে: 'bachabe', বাঁচবে: 'bachbe', আগেটা: 'ager-ta',
  বুঝলাম: 'bujhlam', সাধারণত: 'shadharonoto', পরামর্শ: 'poramorsho', করা: 'kora',
  লাগে: 'lage', বেশি: 'beshi', কম: 'kom', উচিত: 'uchit', লাগতে: 'lagte',
  দুটো: 'duto', প্রথম: 'prothom', প্রথমে: 'prothome', দুই: 'dui',
};

export const banglaLetters = /[\u0980-\u09ff]/u;
const banglishWords = /\b(?:ami|amar|amr|amake|tumi|tmr|tomar|kemon|kamon|ki|keno|kore|kori|koro|korbo|korte|kivabe|kibhabe|kmne|bhai|vai|lagche|lagtese|bujhi|bujhtesi|hobe|ajke|kalke|pore|age|bolo|bolba|mathay|onek|chinta|kaj|eita|oita|naki|theke|niye|parbo|parchi|achi|duta|duita|baki|chape|konta)\b/gi;

export function looksBanglish(text) {
  return (text.match(banglishWords) ?? []).length >= 2;
}

export function banglishToBengali(text) {
  const joined = text.replace(/\bkon\s+ta\b/gi, 'konTa');
  return joined.replace(/\b[A-Za-z]+\b/g, (word) => {
    const entry = commonInput[word.toLowerCase()];
    return entry ?? parse(word).bangla;
  });
}

export function bengaliToBanglish(text) {
  return text
    .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6))
    .replace(/[\u0981-\u09ef\u200c\u200d]+/gu, (word) => {
      if (commonOutput[word]) return commonOutput[word];
      let transliterated = Sanscript.t(word, 'bengali', 'itrans')
        .replace(/RRi/g, 'ri').replace(/Ch/g, 'chh')
        .replace(/\^n|~N|~n/g, 'n').replace(/\.[nN]|M/g, 'n')
        .replace(/Sh/g, 'sh').replace(/Y/g, 'y').replace(/v/g, 'b').replace(/A/g, 'a').replace(/I/g, 'i').replace(/U/g, 'u');
      if (/[ক-হড়ঢ়য়ৎ]$/u.test(word)) transliterated = transliterated.replace(/a$/, '');
      return transliterated.toLowerCase();
    })
    .replace(/।/g, '.');
}
