/** Protocol-neutral vote rules. Opaque identifiers remain opaque; no synthetic QQ numbers. */
export const defaultGroupVoteSettings = Object.freeze({ VoteBan:false,VoteKick:false,outTime:180,minNum:4,BanTime:3600,veto:true,voteAdmin:false });
export function groupVoteThreshold(yes:number,no:number,minimum:number):boolean {
 return Number.isSafeInteger(yes)&&Number.isSafeInteger(no)&&Number.isSafeInteger(minimum)&&yes>=0&&no>=0&&minimum>=1&&yes>no&&yes>=minimum;
}
export function createScopedVoteTally<Actor extends string|number>(issuer:Actor){
 const voters=new Set<Actor>([issuer]);let yes=1,no=0;
 return {get yes(){return yes;},get no(){return no;},get size(){return voters.size;},has:(actor:Actor)=>voters.has(actor),
  cast(actor:Actor,support:boolean):'counted'|'duplicate'|'limit'{if(voters.has(actor))return 'duplicate';if(voters.size>=10000)return 'limit';voters.add(actor);if(support)yes++;else no++;return 'counted';},
  passes:(minimum:number)=>groupVoteThreshold(yes,no,minimum)};
}
