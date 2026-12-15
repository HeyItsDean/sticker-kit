// The words an image model is asked about. A zero-shot image model (CLIP) cannot invent words, it can only say which of
// a list fits a picture best, so this list is what stickers get called. It is aimed at what stickers and memes are
// about: feelings, gestures, animals, food, things, actions and the look of the picture.
//
// Each word may carry an emoji. Those make the emoji part work even before the optional emoji model is downloaded,
// and they are added to what that model finds. Words are English; so are the models.

type Group = 'feeling' | 'thing' | 'action' | 'style';

export interface Concept {
  word: string;
  emoji?: string;
  group: Group;
  /** The sentence the image model is shown the word in. */
  prompt: string;
}

const TEMPLATES: Record<Group, (word: string) => string> = {
  feeling: (w) => `a sticker of a character feeling ${w}`,
  thing: (w) => `a sticker of ${/^[aeiou]/.test(w) ? 'an' : 'a'} ${w}`,
  action: (w) => `a sticker of someone ${w}`,
  style: (w) => `a ${w} picture`,
};

// "word emoji" per entry, separated by commas. No emoji is fine.
const SOURCE: Record<Group, string> = {
  feeling:
    'happy 😀,sad 😢,angry 😠,crying 😭,laughing 😂,excited 🤩,surprised 😮,shocked 😱,scared 😨,confused 😕,embarrassed 😳,sleepy 😴,tired 🥱,bored 😑,annoyed 😒,proud 😌,jealous 😒,nervous 😬,worried 😟,disgusted 🤢,smug 😏,cool 😎,silly 🤪,in love 😍,grateful 🙏,hopeful 🤞,lonely 🥺,guilty 😔,relieved 😌,furious 😡,sick 🤒,dizzy 😵,hungry 🤤,thinking 🤔,suspicious 🤨,evil 😈,innocent 😇,cute 🥰,sassy 💅,dramatic 🎭,done 😩,hyped 🔥,chill 😌,sorry 🙏,celebrating 🎉,romantic ❤️,friendly 🤗,determined 💪,stressed 😰,heartbroken 💔',
  thing:
    'heart ❤️,star ⭐,fire 🔥,sparkles ✨,rainbow 🌈,sun ☀️,moon 🌙,cloud ☁️,rain 🌧️,snow ❄️,lightning ⚡,flower 🌸,rose 🌹,tree 🌳,plant 🌱,mountain ⛰️,beach 🏖️,ocean 🌊,city 🏙️,house 🏠,car 🚗,bus 🚌,train 🚆,plane ✈️,rocket 🚀,boat ⛵,bicycle 🚲,robot 🤖,alien 👽,ghost 👻,skull 💀,monster 👹,angel 😇,devil 😈,clown 🤡,pirate 🏴‍☠️,ninja 🥷,wizard 🧙,fairy 🧚,vampire 🧛,zombie 🧟,dragon 🐉,unicorn 🦄,cat 🐱,dog 🐶,kitten 🐱,puppy 🐶,bird 🐦,duck 🦆,chicken 🐔,owl 🦉,penguin 🐧,fish 🐟,shark 🦈,whale 🐳,octopus 🐙,frog 🐸,turtle 🐢,snake 🐍,lizard 🦎,dinosaur 🦖,horse 🐴,cow 🐮,pig 🐷,sheep 🐑,goat 🐐,rabbit 🐰,mouse 🐭,hamster 🐹,fox 🦊,wolf 🐺,bear 🐻,panda 🐼,koala 🐨,monkey 🐵,gorilla 🦍,lion 🦁,tiger 🐯,elephant 🐘,giraffe 🦒,zebra 🦓,deer 🦌,bat 🦇,butterfly 🦋,bee 🐝,spider 🕷️,ant 🐜,snail 🐌,crab 🦀,pizza 🍕,burger 🍔,fries 🍟,hot dog 🌭,taco 🌮,sushi 🍣,ramen 🍜,rice 🍚,bread 🍞,cheese 🧀,egg 🥚,bacon 🥓,cake 🍰,cupcake 🧁,cookie 🍪,donut 🍩,ice cream 🍦,chocolate 🍫,candy 🍬,popcorn 🍿,apple 🍎,banana 🍌,strawberry 🍓,watermelon 🍉,lemon 🍋,avocado 🥑,pineapple 🍍,peach 🍑,cherry 🍒,carrot 🥕,potato 🥔,corn 🌽,pepper 🌶️,mushroom 🍄,coffee ☕,tea 🍵,beer 🍺,wine 🍷,cocktail 🍸,milk 🥛,water 💧,bottle 🍼,gift 🎁,balloon 🎈,party 🎉,confetti 🎊,candle 🕯️,crown 👑,trophy 🏆,medal 🏅,money 💰,coin 🪙,diamond 💎,key 🔑,lock 🔒,bell 🔔,clock ⏰,phone 📱,laptop 💻,keyboard ⌨️,computer 🖥️,camera 📷,television 📺,headphones 🎧,microphone 🎤,guitar 🎸,piano 🎹,drum 🥁,music 🎵,book 📖,pencil ✏️,paper 📄,envelope ✉️,light bulb 💡,battery 🔋,magnifying glass 🔍,flag 🏳️,tent ⛺,umbrella ☂️,glasses 👓,sunglasses 🕶️,hat 🎩,shirt 👕,shoe 👟,bag 👜,ring 💍,toilet 🚽,bed 🛏️,couch 🛋️,bomb 💣,sword ⚔️,gun 🔫,knife 🔪,hammer 🔨,tool 🔧,syringe 💉,pill 💊,soccer ball ⚽,basketball 🏀,football 🏈,tennis 🎾,video game 🎮,dice 🎲,chess ♟️,paint 🎨,baby 👶,boy 👦,girl 👧,man 👨,woman 👩,old person 🧓,family 👪,couple 💑,crowd 👥,face 🙂,eyes 👀,mouth 👄,tongue 👅,hand ✋,fist ✊,brain 🧠,bone 🦴,tooth 🦷,poop 💩,question mark ❓,exclamation mark ❗,arrow ➡️,check mark ✅,cross mark ❌,warning ⚠️,sign 🪧,number 🔢,letter 🔤,text 💬,speech bubble 💬,logo ,meme 🐸,reaction 😅,celebrity ,movie character ,video game character 🎮,superhero 🦸,cartoon character ,anime character ,mascot ,person 🧑,animal 🐾,food 🍽️,drink 🥤,plant 🌿,nature 🍃,space 🌌,planet 🪐,earth 🌍,sky 🌤️',
  action:
    'waving 👋,smiling 😊,winking 😉,blowing a kiss 😘,hugging 🤗,kissing 😘,dancing 💃,running 🏃,walking 🚶,jumping 🤸,sleeping 😴,eating 🍴,drinking 🥤,cooking 🍳,singing 🎤,playing music 🎶,playing a game 🎮,working 💼,typing ⌨️,reading 📖,writing ✍️,texting 📱,driving 🚗,swimming 🏊,fighting 🥊,punching 👊,kicking 🦵,throwing 🎯,falling 🤕,flying 🕊️,climbing 🧗,pointing 👉,clapping 👏,thumbs up 👍,thumbs down 👎,peace sign ✌️,ok sign 👌,fingers crossed 🤞,shrugging 🤷,facepalm 🤦,bowing 🙇,praying 🙏,saluting 🫡,shushing 🤫,yawning 🥱,sneezing 🤧,coughing 😷,screaming 😱,yelling 📢,whispering 🤫,rolling eyes 🙄,staring 👀,thinking hard 🤔,counting 🔢,celebrating 🎉,cheering 📣,toasting 🥂,winning 🏆,losing 😞,giving up 🏳️,waiting ⏳,hiding 🙈,peeking 👀,sneaking 🥷,laughing out loud 🤣,crying with laughter 😂,mind blown 🤯,drooling 🤤,lifting weights 🏋️,exercising 🏃,meditating 🧘,shopping 🛍️,paying 💳,taking a photo 📸,taking a selfie 🤳,calling 📞,saying hello 👋,saying goodbye 👋,saying thank you 🙏,saying good morning ☀️,saying good night 🌙,saying congratulations 🎉,saying happy birthday 🎂,saying i love you 🥰,saying yes ✅,saying no 🚫,saying sorry 🙏,saying please 🥺,saying wow 😮,saying lol 😂,saying omg 😱,saying ok 👌,saying cheers 🥂,saying bye 👋',
  style:
    'cartoon,anime,pixel art,3d render,photo,drawing,watercolor,black and white,neon,vintage,minimal,glitter,comic,emoji style,hand drawn,meme,screenshot,logo,text only,gif reaction',
};

/** Words that read badly as a tag, or that are only there to help the image model, are not kept as tags. */
const HIDDEN = new Set(['face', 'person', 'animal', 'food', 'drink', 'nature', 'sign', 'number', 'letter', 'text', 'logo', 'celebrity', 'cartoon character', 'anime character', 'movie character', 'video game character', 'mascot', 'reaction']);

function parse(group: Group, source: string): Concept[] {
  return source.split(',').map((entry) => {
    const [word, emoji] = entry.trim().split(/\s(?=\S+$)/);
    const clean = emoji && /\p{Extended_Pictographic}/u.test(emoji) ? emoji : undefined;
    const label = clean ? word : entry.trim();
    return { word: label, emoji: clean, group, prompt: TEMPLATES[group](label) };
  });
}

const seen = new Set<string>();
/** Each word once, in the first group that lists it. */
export const CONCEPTS: Concept[] = (Object.keys(SOURCE) as Group[]).flatMap((group) => parse(group, SOURCE[group])).filter((c) => !seen.has(c.word) && !!seen.add(c.word));

/** Concepts that may become a tag. */
export const isTag = (concept: Concept) => !HIDDEN.has(concept.word);

/** The sentence used when asking the image model "is the picture mostly this". Same shape as above for every word. */
export const PROMPTS = CONCEPTS.map((c) => c.prompt);

/** A fixed marker so a stored vocabulary is rebuilt whenever this list changes. */
export const VOCAB_VERSION = `v1-${CONCEPTS.length}`;
