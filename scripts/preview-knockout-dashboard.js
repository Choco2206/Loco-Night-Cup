'use strict';
const fs = require('fs');
const path = require('path');
const { renderKnockoutDashboard } = require('../utils/knockout-dashboard-renderer');
const fixtures = {
  round_of_32: [ ['Le Venin','Untd Trickster',3,1], ['Rosenthal TC','WSV eSports',2,1], ['XEVOR TC','Fc Pfaffi',3,0], ['Calcio Strada','FC Rooted',1,2], ['TerroR Squad XL','FC Kolosskok',4,0], ['Fc Emdo','Damirs XI',0,2], ['VfB Lübeck','OBLIVION CF',1,0], ['Ulm eSports','Impulse CF',3,0], ['FC DOMINANZ','Locolinho',2,1], ['ACG EICHSTÄTT','SavageClub',4,1], ['Jedinstvo eSp','SleepyJoe',3,2], ['LaJoya x','VFB Schinkel XI',3,0], ['FC Galaxy e-Sports','Revenge',1,4], ['CW BlueDragons','TSV Ilshofen',4,1], ['Troll X','Saarland XI',4,0], ['MSV 04 Hilden eSports','StrohhutbandeTc',8,9] ],
  round_of_16: [ ['Le Venin','Rosenthal TC',0,1], ['XEVOR TC','FC Rooted',2,3], ['TerroR Squad XL','Damirs XI',3,2], ['VfB Lübeck','Ulm eSports',3,0], ['FC DOMINANZ','ACG EICHSTÄTT',0,3], ['Jedinstvo eSp','LaJoya x',1,0], ['Revenge','CW BlueDragons',4,1], ['Troll X','StrohhutbandeTc',5,3] ],
  quarter_final: [ ['Rosenthal TC','FC Rooted',0,1], ['TerroR Squad XL','VfB Lübeck',1,0], ['ACG EICHSTÄTT','Jedinstvo eSp',4,2], ['Revenge','Troll X',6,3] ],
  semi_final: [ ['FC Rooted','TerroR Squad XL',4,2], ['ACG EICHSTÄTT','Revenge',4,1] ],
  third_place: [ ['TerroR Squad XL','Revenge',3,0] ],
  final: [ ['FC Rooted','ACG EICHSTÄTT',1,0] ],
};
async function main() {
  const dir=path.resolve(process.argv[2] || 'preview/knockout');fs.mkdirSync(dir,{recursive:true});
  for(const [roundKey, rows] of Object.entries(fixtures)) {
    const matches=rows.map(([home,away,homeGoals,awayGoals])=>({home:{type:'team',teamId:home,displayName:home},away:{type:'team',teamId:away,displayName:away},status:'confirmed',result:{homeGoals,awayGoals}}));
    const image=await renderKnockoutDashboard({event:{cycle:{eventDate:'2026-12-25'}},roundKey,matches,demo:true});
    fs.writeFileSync(path.join(dir,image.fileName),image.buffer);
  }
  console.log(dir);
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={fixtures};
