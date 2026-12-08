function kind(char){const c=char.normalize('NFKC');return c==='。'?'.':c}
export function punctuationViolation(text){let previous=null,run=0;for(const char of text){if(!/\p{P}/u.test(char)){previous=null;run=0;continue}const k=kind(char);run=k===previous?run+1:1;previous=k;if(run>((k==='.'||k==='!')?3:1))return true}return false}
function singleAppendViolation(text,char){if(!/\p{P}/u.test(char))return false;const k=kind(char),limit=(k==='.'||k==='!')?3:1;let run=1;for(const c of Array.from(text).reverse()){if(!/\p{P}/u.test(c)||kind(c)!==k)break;if(++run>limit)return true}return false}

export function appendedPunctuationViolation(text,contribution){let prefix=text;for(const char of contribution){if(singleAppendViolation(prefix,char))return true;prefix+=char}return false}
