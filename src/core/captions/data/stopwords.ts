// spec: FEATURES §1.4.2, LOCALIZATION §1, §3.4
const STOPWORD_LISTS: Readonly<Record<string, readonly string[]>> = {
  en: [
    'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are',
    'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but',
    'by', 'can', 'could', 'did', 'do', 'does', 'doing', 'down', 'during', 'each', 'few', 'for',
    'from', 'further', 'get', 'got', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers',
    'herself', 'him', 'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its',
    'itself', 'just', 'let', 'like', 'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not',
    'now', 'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our', 'ours', 'ourselves', 'out',
    'over', 'own', 'really', 'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the',
    'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this', 'those',
    'through', 'to', 'too', 'under', 'until', 'up', 'very', 'was', 'we', 'were', 'what', 'when',
    'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'would', 'you', 'your',
    'yours', 'yourself', 'yourselves',
  ],
  es: [
    'a', 'al', 'algo', 'algunas', 'algunos', 'ante', 'antes', 'como', 'con', 'contra', 'cual',
    'cuando', 'de', 'del', 'desde', 'donde', 'durante', 'e', 'el', 'ella', 'ellas', 'ellos', 'en',
    'entre', 'era', 'es', 'esa', 'esas', 'ese', 'eso', 'esos', 'esta', 'estaba', 'estado',
    'estamos', 'estan', 'estar', 'estas', 'este', 'esto', 'estos', 'estoy', 'fue', 'fueron', 'ha',
    'habia', 'han', 'hasta', 'hay', 'la', 'las', 'le', 'les', 'lo', 'los', 'mas', 'me', 'mi',
    'mis', 'mucho', 'muy', 'nada', 'ni', 'no', 'nos', 'nosotros', 'nuestra', 'nuestro', 'o',
    'otra', 'otro', 'para', 'pero', 'poco', 'por', 'porque', 'que', 'quien', 'se', 'sea', 'ser',
    'si', 'sido', 'sin', 'sobre', 'somos', 'son', 'soy', 'su', 'sus', 'tambien', 'te', 'tengo',
    'ti', 'tiene', 'todo', 'todos', 'tu', 'tus', 'un', 'una', 'uno', 'unos', 'y', 'ya', 'yo',
  ],
  fr: [
    'a', 'ai', 'au', 'aux', 'avec', 'ce', 'ces', 'cette', 'comme', 'dans', 'de', 'des', 'du',
    'elle', 'elles', 'en', 'est', 'et', 'etaient', 'etais', 'etait', 'ete', 'etes', 'etre', 'eu',
    'fait', 'il', 'ils', 'je', 'la', 'le', 'les', 'leur', 'leurs', 'lui', 'ma', 'mais', 'me',
    'meme', 'mes', 'moi', 'mon', 'ne', 'nos', 'notre', 'nous', 'on', 'ont', 'ou', 'par', 'pas',
    'plus', 'pour', 'quand', 'que', 'quel', 'quelle', 'qui', 'sa', 'sans', 'se', 'ses', 'si',
    'sont', 'sur', 'ta', 'te', 'tes', 'toi', 'ton', 'tous', 'tout', 'toute', 'tres', 'tu', 'un',
    'une', 'vos', 'votre', 'vous', 'y', 'à', 'ça', 'été', 'être',
  ],
  de: [
    'aber', 'alle', 'allem', 'allen', 'aller', 'alles', 'als', 'also', 'am', 'an', 'ander', 'auch',
    'auf', 'aus', 'bei', 'bin', 'bis', 'bist', 'da', 'damit', 'dann', 'das', 'dass', 'daß', 'dein',
    'dem', 'den', 'der', 'des', 'dessen', 'dich', 'die', 'dies', 'diese', 'diesem', 'diesen',
    'dieser', 'dieses', 'dir', 'doch', 'dort', 'du', 'durch', 'ein', 'eine', 'einem', 'einen',
    'einer', 'eines', 'er', 'es', 'etwas', 'euch', 'euer', 'für', 'gegen', 'gewesen', 'hab',
    'habe', 'haben', 'hat', 'hatte', 'hatten', 'hier', 'hin', 'hinter', 'ich', 'ihm', 'ihn',
    'ihnen', 'ihr', 'ihre', 'im', 'in', 'indem', 'ins', 'ist', 'jede', 'jeder', 'jedes', 'jetzt',
    'kann', 'kein', 'keine', 'keinem', 'keinen', 'keiner', 'man', 'mein', 'meine', 'mich', 'mir',
    'mit', 'muss', 'nach', 'nicht', 'nichts', 'noch', 'nun', 'nur', 'ob', 'oder', 'ohne', 'sehr',
    'sein', 'seine', 'sich', 'sie', 'sind', 'so', 'solche', 'soll', 'sondern', 'sonst', 'über',
    'um', 'und', 'uns', 'unser', 'unter', 'viel', 'vom', 'von', 'vor', 'war', 'waren', 'warst',
    'was', 'weg', 'weil', 'weiter', 'welche', 'welcher', 'welches', 'wenn', 'wer', 'werde',
    'werden', 'wie', 'wieder', 'will', 'wir', 'wird', 'wirst', 'wo', 'wollen', 'wollte', 'würde',
    'zu', 'zum', 'zur', 'zwar', 'zwischen',
  ],
  it: [
    'a', 'ad', 'al', 'alla', 'alle', 'allo', 'anche', 'avere', 'che', 'chi', 'ci', 'come', 'con',
    'contro', 'cosa', 'cui', 'da', 'dal', 'dalla', 'dalle', 'dallo', 'dei', 'del', 'della',
    'delle', 'dello', 'di', 'dove', 'e', 'ed', 'era', 'erano', 'essere', 'fa', 'fatto', 'fra',
    'fu', 'gli', 'ha', 'hai', 'hanno', 'ho', 'i', 'il', 'in', 'io', 'la', 'le', 'lei', 'li', 'lo',
    'loro', 'lui', 'ma', 'me', 'mi', 'mia', 'mio', 'molto', 'ne', 'nei', 'nel', 'nella', 'nelle',
    'nello', 'no', 'noi', 'non', 'nostra', 'nostro', 'o', 'ogni', 'per', 'perche', 'perché',
    'piu', 'più', 'poi', 'quale', 'quando', 'quanto', 'quasi', 'quella', 'quelle', 'quello',
    'questa', 'queste', 'questi', 'questo', 'qui', 'se', 'sei', 'senza', 'si', 'sia', 'siamo',
    'siete', 'sono', 'sopra', 'sotto', 'sta', 'stai', 'stanno', 'stato', 'sto', 'su', 'sua',
    'sue', 'sui', 'sul', 'sulla', 'suo', 'suoi', 'ti', 'tra', 'tu', 'tua', 'tuo', 'tutti',
    'tutto', 'un', 'una', 'uno', 'vi', 'voi', 'vostra', 'vostro', 'è',
  ],
  pt: [
    'a', 'ao', 'aos', 'aquela', 'aquele', 'as', 'ate', 'até', 'com', 'como', 'da', 'das', 'de',
    'dela', 'dele', 'deles', 'depois', 'do', 'dos', 'e', 'ela', 'elas', 'ele', 'eles', 'em',
    'entre', 'era', 'eram', 'essa', 'esse', 'esta', 'estamos', 'estao', 'estar', 'estas', 'este',
    'estes', 'estou', 'eu', 'foi', 'fomos', 'for', 'foram', 'ha', 'há', 'isso', 'isto', 'ja', 'já',
    'lhe', 'lhes', 'mais', 'mas', 'me', 'mesmo', 'meu', 'meus', 'minha', 'muito', 'na', 'nao',
    'não', 'nas', 'nem', 'no', 'nos', 'nós', 'nossa', 'nosso', 'num', 'numa', 'o', 'os', 'ou',
    'para', 'pela', 'pelas', 'pelo', 'pelos', 'por', 'porque', 'qual', 'quando', 'que', 'quem',
    'sao', 'são', 'se', 'seja', 'sem', 'ser', 'sera', 'seu', 'seus', 'so', 'só', 'somos', 'sou',
    'sua', 'suas', 'tambem', 'também', 'te', 'tem', 'têm', 'temos', 'tenho', 'ter', 'teu', 'tua',
    'tudo', 'um', 'uma', 'voce', 'você', 'voces', 'vocês', 'é',
  ],
  nl: [
    'aan', 'af', 'al', 'alles', 'als', 'altijd', 'andere', 'ben', 'bij', 'daar', 'dan', 'dat',
    'de', 'der', 'deze', 'die', 'dit', 'doch', 'doen', 'door', 'dus', 'een', 'eens', 'en', 'er',
    'ge', 'geen', 'geweest', 'haar', 'had', 'heb', 'hebben', 'heeft', 'hem', 'het', 'hier', 'hij',
    'hoe', 'hun', 'iemand', 'iets', 'ik', 'in', 'is', 'ja', 'je', 'kan', 'kon', 'kunnen', 'maar',
    'me', 'meer', 'men', 'met', 'mij', 'mijn', 'moet', 'na', 'naar', 'niet', 'niets', 'nog', 'nu',
    'of', 'om', 'omdat', 'onder', 'ons', 'ook', 'op', 'over', 'reeds', 'te', 'tegen', 'toch',
    'toen', 'tot', 'u', 'uit', 'uw', 'van', 'veel', 'voor', 'want', 'waren', 'was', 'wat', 'we',
    'wel', 'werd', 'wezen', 'wie', 'wij', 'wil', 'worden', 'zal', 'ze', 'zei', 'zelf', 'zich',
    'zij', 'zijn', 'zo', 'zonder', 'zou',
  ],
  // ~250 Polish stopwords per LOCALIZATION §3.4
  pl: [
    'a', 'aby', 'ach', 'acz', 'aczkolwiek', 'aj', 'albo', 'ale', 'ależ', 'ani', 'aż', 'bardziej',
    'bardzo', 'będą', 'będzie', 'będziesz', 'będziemy', 'będę', 'bez', 'bo', 'bowiem', 'by',
    'być', 'był', 'była', 'byłam', 'byłaś', 'byłem', 'byłeś', 'byli', 'byliśmy', 'było', 'były',
    'bynajmniej', 'cała', 'całej', 'całego', 'cały', 'całym', 'cali', 'ci', 'ciebie', 'cię', 'co',
    'cokolwiek', 'coraz', 'coś', 'czasami', 'czasem', 'czego', 'czemu', 'czy', 'czyli', 'czym',
    'daleko', 'dla', 'dlaczego', 'dlatego', 'do', 'dobrze', 'dokąd', 'dość', 'dużo', 'dwa', 'dwaj',
    'dwie', 'dwoje', 'dziś', 'dzisiaj', 'gdy', 'gdyby', 'gdybym', 'gdybyś', 'gdyż', 'gdzie',
    'gdziekolwiek', 'gdzieś', 'go', 'i', 'ich', 'ile', 'im', 'inna', 'inne', 'inny', 'innych',
    'innym', 'iż', 'ja', 'jak', 'jaka', 'jakaś', 'jakby', 'jaki', 'jakichś', 'jakie', 'jakiego',
    'jakiej', 'jakim', 'jakiś', 'jakiż', 'jakkolwiek', 'jako', 'jakoś', 'ją', 'je', 'jeden',
    'jedna', 'jednak', 'jednakże', 'jedno', 'jednego', 'jednej', 'jednym', 'jego', 'jej', 'jemu',
    'jest', 'jestem', 'jesteś', 'jesteśmy', 'jesteście', 'jeszcze', 'jeśli', 'jeżeli', 'już',
    'każda', 'każde', 'każdego', 'każdej', 'każdy', 'każdym', 'kiedy', 'kilka', 'kilku', 'kim',
    'kimś', 'kogo', 'komu', 'kto', 'ktokolwiek', 'ktoś', 'która', 'które', 'którego', 'której',
    'który', 'których', 'którym', 'którzy', 'którą', 'ku', 'lat', 'lecz', 'lub', 'ma', 'mają',
    'mam', 'mamy', 'masz', 'mało', 'mi', 'mimo', 'między', 'mną', 'mnie', 'mogą', 'mogę', 'moi',
    'moim', 'moja', 'moje', 'mojego', 'mojej', 'może', 'możesz', 'możliwe', 'można', 'mój', 'mu',
    'musi', 'musisz', 'muszę', 'my', 'na', 'nad', 'nam', 'nami', 'nas', 'nasi', 'nasz', 'nasza',
    'nasze', 'naszego', 'naszej', 'naszych', 'natomiast', 'natychmiast', 'nawet', 'nią', 'nic',
    'nich', 'nie', 'niech', 'niego', 'niej', 'niemu', 'nigdy', 'nim', 'nimi', 'niż', 'no', 'o',
    'obok', 'od', 'około', 'on', 'ona', 'one', 'oni', 'ono', 'oraz', 'oto', 'pan', 'pana', 'pani',
    'po', 'pod', 'podczas', 'pomimo', 'ponad', 'ponieważ', 'powinien', 'powinna', 'powinni',
    'powinno', 'poza', 'prawie', 'przecież', 'przed', 'przede', 'przedtem', 'przez', 'przy',
    'roku', 'również', 'sam', 'sama', 'sami', 'samo', 'są', 'się', 'skąd', 'sobie', 'sobą',
    'sposób', 'swoje', 'swoim', 'swój', 'ta', 'tak', 'taka', 'taki', 'takie', 'takiego', 'takiej',
    'takim', 'także', 'tam', 'te', 'tego', 'tej', 'ten', 'teraz', 'też', 'to', 'tobą', 'tobie',
    'toteż', 'trzeba', 'tu', 'tutaj', 'twoi', 'twoim', 'twoja', 'twoje', 'twym', 'twój', 'ty',
    'tych', 'tylko', 'tym', 'u', 'w', 'wam', 'wami', 'was', 'wasz', 'wasza', 'wasze', 'we',
    'według', 'wiele', 'wielu', 'więc', 'więcej', 'wszyscy', 'wszystkich', 'wszystkie',
    'wszystkim', 'wszystko', 'wtedy', 'wy', 'właśnie', 'z', 'za', 'zapewne', 'zawsze', 'ze',
    'znowu', 'znów', 'został', 'została', 'zostało', 'zostały', 'żaden', 'żadna', 'żadne',
    'żadnych', 'że', 'żeby',
  ],
  ru: [
    'а', 'без', 'более', 'бы', 'был', 'была', 'были', 'было', 'быть', 'в', 'вам', 'вас', 'весь',
    'во', 'вот', 'все', 'всего', 'всех', 'вы', 'где', 'да', 'даже', 'для', 'до', 'его', 'ее',
    'если', 'есть', 'еще', 'же', 'за', 'здесь', 'и', 'из', 'или', 'им', 'их', 'к', 'как', 'ко',
    'когда', 'кто', 'ли', 'либо', 'мне', 'может', 'мы', 'на', 'надо', 'наш', 'не', 'него', 'нее',
    'нет', 'ни', 'них', 'но', 'ну', 'о', 'об', 'однако', 'он', 'она', 'они', 'оно', 'от', 'очень',
    'по', 'под', 'при', 'с', 'со', 'так', 'также', 'такой', 'там', 'те', 'тем', 'то', 'того',
    'тоже', 'той', 'только', 'том', 'ты', 'у', 'уже', 'хотя', 'чего', 'чей', 'чем', 'что',
    'чтобы', 'чье', 'эта', 'эти', 'это', 'я',
  ],
  tr: [
    'acaba', 'ama', 'aslında', 'az', 'bazı', 'belki', 'ben', 'beni', 'benim', 'beri', 'bile',
    'bir', 'birkaç', 'birşey', 'biz', 'bize', 'bizi', 'bizim', 'bu', 'buna', 'bunda', 'bundan',
    'bunu', 'bunun', 'burada', 'çok', 'çünkü', 'da', 'daha', 'dahi', 'de', 'defa', 'diye', 'eğer',
    'en', 'gibi', 'hem', 'hep', 'hepsi', 'her', 'hiç', 'için', 'ile', 'ise', 'işte', 'kadar',
    'keşke', 'ki', 'kim', 'kime', 'kimi', 'kimin', 'mı', 'mi', 'mu', 'mü', 'nasıl', 'ne', 'neden',
    'nerde', 'nerede', 'nereye', 'niçin', 'niye', 'o', 'olan', 'olarak', 'oldu', 'olduğu', 'olur',
    'ona', 'ondan', 'onlar', 'onu', 'onun', 'oysa', 'sanki', 'sen', 'senden', 'seni', 'senin',
    'siz', 'sizi', 'sizin', 'şey', 'şu', 'şuna', 'şunda', 'şundan', 'şunu', 'tabi', 'tamam', 'tüm',
    've', 'veya', 'ya', 'yani', 'yine', 'yoksa', 'zaten',
  ],
  ja: [
    'の', 'に', 'は', 'を', 'た', 'が', 'で', 'て', 'と', 'し', 'れ', 'さ', 'ある', 'いる', 'も',
    'する', 'から', 'な', 'こと', 'として', 'い', 'や', 'れる', 'など', 'なっ', 'ない', 'この',
    'ため', 'その', 'あっ', 'よう', 'また', 'もの', 'という', 'あり', 'まで', 'られ', 'なる',
    'へ', 'か', 'だ', 'これ', 'によって', 'により', 'おり', 'より', 'による', 'ず', 'なり',
    'られる', 'において', 'ば', 'なかっ', 'なく', 'しかし', 'について', 'せ', 'だっ', 'その後',
    'できる', 'それ', 'う', 'ので', 'なお', 'のみ', 'でき', 'き', 'つ', 'における', 'および',
    'いう', 'さらに', 'でも', 'ら', 'たり', 'その他', 'に関する', 'たち', 'ます', 'ん', 'なら',
    'に対して', '特に', 'せる', '及び', 'これら', 'とき', 'では', 'にて', 'ほか', 'ながら',
    'うち', 'そして', 'とともに', 'ただし', 'かつて', 'それぞれ', 'または', 'お', 'ほど',
    'ものの', 'に対する', 'ほとんど', 'と共に', 'といった', 'です', 'とも', 'ところ', 'ここ',
  ],
  zh: [
    '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也',
    '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好', '自己', '这', '那', '他',
    '她', '它', '们', '来', '为', '之', '与', '或', '而', '但', '但是', '因为', '所以', '如果',
    '虽然', '然后', '而且', '或者', '还是', '可以', '可能', '已经', '还', '把', '被', '让', '给',
    '从', '对', '向', '比', '跟', '以', '及', '等', '什么', '怎么', '为什么', '哪里', '谁', '吗',
    '呢', '吧', '啊', '呀', '哦', '嗯', '哈', '啦', '这个', '那个', '这些', '那些', '这里', '那里',
  ],
};

const STOPWORD_SETS = new Map<string, ReadonlySet<string>>(
  Object.entries(STOPWORD_LISTS).map(([lang, list]) => [lang, new Set(list)]),
);

const EMPTY_SET: ReadonlySet<string> = new Set();

export const STOPWORD_LANGUAGES: readonly string[] = Object.keys(STOPWORD_LISTS);

export function getStopwords(language: string): ReadonlySet<string> {
  const base = language.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return STOPWORD_SETS.get(base) ?? EMPTY_SET;
}

export function isStopword(word: string, language: string): boolean {
  const set = getStopwords(language);
  if (set.size === 0) return false;
  const cleaned = word
    .trim()
    .toLocaleLowerCase()
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '');
  return set.has(cleaned);
}
