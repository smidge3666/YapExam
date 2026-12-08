// Independent, manually reviewed source totals/physical page ranges.
// These are acceptance fixtures only, never production grading rules.
export const sourceMaps = {
  "Putrajaya Chemistry": {
    notes: ["Section A heading incorrectly prints 20; individual marks total 60.", "Scheme p13 is visually blank. Question p14 has damaged flate streams but renders legibly."],
    roots: [
      [1,"2-3","1",5],[2,"3-4","1-2",5],[3,"5-6","2",6],[4,"7-8","3",7],
      [5,"9-10","4-5",8],[6,"11-12","5-6",9],[7,"13-15","7-8",10],[8,"16-18","9-10",10],
      [9,"19-20","11-12,14",20],[10,"21-23","15-17",20],[11,"24-26","18-19",20],
    ],
  },
  "MRSM Chemistry": {
    notes: ["Physical p17, p26 and p28 contain context-bearing material; answer-only pages are excluded."],
    roots: [
      [1,"2-3","4",5],[2,"4-5","5",5],[3,"6-7","6",6],[4,"8-9","7-8",7],
      [5,"10-12","9-10",8],[6,"13-14","11-12",9],[7,"15-18","13-14",10],[8,"19-21","15-16",10],
      [9,"22-24","17-19",20],[10,"25-29","20-23",20],[11,"34-36","24-28",20],
    ],
  },
  "Pahang Chemistry": {
    notes: ["Question PDF starts at a question rather than cover. Scheme p1 is Paper 1."],
    roots: [
      [1,"1-2","2",5],[2,"2-3","2",5],[3,"3-4","3",6],[4,"4-6","3",7],
      [5,"7-9","4",8],[6,"9-11","5",9],[7,"12-14","6",10],[8,"14-16","7-8",10],
      [9,"17-18","9-10",20],[10,"19-21","11-13",20],[11,"22-24","14-15",20],
    ],
  },
  "Selangor Set 2 Chemistry": {
    notes: ["Q4(d) question prints 1 while scheme awards 2; Q4 source totals disagree (6 vs 7). Q2(b) source gives nonintegral nucleon number."],
    sourceConflicts: [4],
    roots: [
      [1,"2-3","4",5],[2,"3-4","4",5],[3,"5-6","5",6],[4,"7","5-7",7],
      [5,"8-9","7-8",8],[6,"10-11","9",9],[7,"12-13","10",10],[8,"14-15","11",10],
      [9,"16-18","12-13",20],[10,"19-21","13-16",20],[11,"22-23","17-18",20],
    ],
  },
  "Johor Physics": {
    notes: ["Q2 printed individual marks total 5 but scheme footer incorrectly says 4."],
    roots: [
      [1,"4","2",4],[2,"5","3",5],[3,"6","4",6],[4,"7-8","5",9],
      [5,"8-10","6-7",9],[6,"10-12","7-8",9],[7,"13-15","8-9",9],[8,"15-16","9-10",9],
      [9,"17-19","11-13",20],[10,"20-21","13-14",20],[11,"22-23","15-17",20],
    ],
  },
};
export const independentAnswers = {
  "Putrajaya Chemistry": {
    "1(a)": {text:"Saponification",expected:1},
    "1(d)": {text:"It still cleans in seawater because calcium and magnesium ions do not produce insoluble scum with the detergent.",expected:2},
    "2(c)": {text:"Tin",expected:1},
    "3(d)": {text:"(28 × 92.23 + 29 × 4.67 + 30 × 3.10)/100 = 28.11",expected:2},
    "4(a)": {text:"Transition element",expected:1},
    "7(a)": {text:"Insoluble salt",expected:1},
    "8(a)": {text:"Strong alkali",expected:1},
  },
  "MRSM Chemistry": {
    "3(b)": {text:"Reuse the shopping bags so fewer are discarded and fewer new bags need to be made.",expected:2},
  },
  "Pahang Chemistry": {
    "1(c)": {text:"t₂ °C",expected:1},
    "1(d)": {text:"The molecules take in thermal energy, which goes into overcoming intermolecular attractions during melting.",expected:2},
  },
  "Selangor Set 2 Chemistry": {
    "4(c)": {text:"Let A be the relative atomic mass. n(V)=10.2/A; n(O)=8/16=0.50 mol. V:O=2:5, so n(V)=0.50×2/5=0.20 mol. A=10.2/0.20=51.",expected:3},
  },
  "Johor Physics": {
    "2(d)": {text:"72/24=3 half-lives. 80×(1/2)^3=10 g.",expected:2},
  },
};
// Independent multi-mark revision cases. Run only on the verified complete
// parent unit; do not mistake an extracted Roman child for a full parent.
export const answerVariants={
  "Putrajaya Chemistry": {unitId:"1(d)",maximum:2,cases:[
    {text:independentAnswers["Putrajaya Chemistry"]["1(d)"].text,expected:2},
    {text:"It still works in seawater.",expected:1},
    {text:"It stops cleaning in seawater because the detergent forms insoluble scum.",expected:0},
  ]},
  "MRSM Chemistry": {unitId:"3(b)",maximum:2,cases:[
    {text:independentAnswers["MRSM Chemistry"]["3(b)"].text,expected:2},
    {text:"Recycle them.",expected:1},
    {text:"Put the bags into the ordinary rubbish bin.",expected:0},
  ]},
  "Pahang Chemistry": {unitId:"1(d)",maximum:2,cases:[
    {text:independentAnswers["Pahang Chemistry"]["1(d)"].text,expected:2},
    {text:"The molecules absorb heat.",expected:1},
    {text:"The heater is switched off so no energy enters the substance.",expected:0},
  ]},
  "Selangor Set 2 Chemistry": {unitId:"4(c)",maximum:3,cases:[
    {text:independentAnswers["Selangor Set 2 Chemistry"]["4(c)"].text,expected:3},
    {text:"n(V)=10.2/A; n(O)=8/16=0.50 mol. V:O=2:5.",expected:2},
    {text:"The relative atomic mass is 18.2.",expected:0},
  ]},
  "Johor Physics": {unitId:"2(d)",maximum:2,cases:[
    {text:independentAnswers["Johor Physics"]["2(d)"].text,expected:2},
    {text:"72/24=3 half-lives; remaining mass = 20 g.",expected:1},
    {text:"72/24=2 half-lives, so 80/2²=20 g.",expected:0},
  ]},
};

const rangePages=range=>new Set(range.split(",").flatMap(r=>{const [a,b=a]=r.split("-").map(Number);return Array.from({length:b-a+1},(_,i)=>a+i)}));
const rootOf=id=>Number(String(id).match(/^\d+/)?.[0]);
export function compareSource(paper,units){
  const fixture=sourceMaps[paper];
  if(!fixture)return null;
  const roots=fixture.roots.map(([root,q,s,expected])=>{
    const matched=units.filter(u=>rootOf(u.id??u.unitId)===root);
    const maximum=u=>u.marks ? (u.marks.status==="resolved" ? u.marks.maximum : null) : (u.maximum??u.questionMarks??u.schemeMaxMarks??null);
    const known=matched.map(maximum).filter(n=>Number.isFinite(n));
    const actual=known.length===matched.length&&matched.length?known.reduce((a,b)=>a+b,0):null;
    const questionPages=[...new Set(matched.flatMap(u=>(u.fragments??[]).map(f=>Number((typeof f==="string"?f:f.pageKey).slice(2)))))].sort((a,b)=>a-b);
    const schemePages=[...new Set(matched.flatMap(u=>u.schemePages??[]))].sort((a,b)=>a-b);
    const outOfRangeQuestion=questionPages.filter(p=>!rangePages(q).has(p));
    const outOfRangeScheme=schemePages.filter(p=>!rangePages(s).has(p));
    const missingSchemePages=[...rangePages(s)].filter(p=>!schemePages.includes(p));
    const unitsWithoutScheme=matched.filter(u=>!u.schemePages?.length).map(u=>u.id??u.unitId);
    return {root,expected,actual,missingSchemePages,unitsWithoutScheme,knownSourceConflict:fixture.sourceConflicts?.includes(root)??false,units:matched.length,unknownMarks:matched.length-known.length,conflictingMarks:matched.filter(u=>u.marks?.status==="conflict").map(u=>u.id??u.unitId),questionPages,schemePages,outOfRangeQuestion,outOfRangeScheme,pass:actual===expected&&!outOfRangeQuestion.length&&!outOfRangeScheme.length&&!missingSchemePages.length&&!unitsWithoutScheme.length};
  });
  const extraRoots=[...new Set(units.map(u=>rootOf(u.id??u.unitId)))].filter(r=>!fixture.roots.some(x=>x[0]===r));
  return {roots,extraRoots,pass:roots.every(r=>r.pass)&&!extraRoots.length,notes:fixture.notes};
}
