export const groupVerificationNumericDefaults = Object.freeze({times:7,time:300,delay:2,min:10,max:100,remind:true});
/** Same non-equal operands and arithmetic distribution as the native group verification. */
export function createGroupVerificationQuestion(min:number,max:number,random:(min:number,maxExclusive:number)=>number){
 const first=random(min,max+1),candidate=random(min,max),second=candidate>=first?candidate+1:candidate;
 const [larger,smaller]=first>second?[first,second]:[second,first],plus=random(0,2)===0;
 return {expression:`${larger} ${plus?'+':'-'} ${smaller}`,answer:String(plus?larger+smaller:larger-smaller)};
}
export function matchesGroupVerificationAnswer(text:string,answer:string,mode:'精确'|'模糊'){return mode==='精确'?text===answer:text.includes(answer);}
