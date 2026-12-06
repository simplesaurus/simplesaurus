// Chemistry words: see word-packs.ts for how `words` and `parts` are read.
// Compounds are built from their IUPAC pieces: a substituent or a
// multiplier, then a parent chain, then the bond and group endings
// (chloro + meth + ane, but + an + ol, cyclo + hex + ene, benz + oic).
import type { PackData } from "../word-packs";

const pack: PackData = {
  words: `
    stoichiometry stoichiometric stoichiometrically molarity molality normality titrant+s titrate+v titration+s
    titrimetric aliquot+s eluent+s eluate+s elute+v elution chromatography chromatographic chromatogram+s
    electrophoresis electrophoretic spectrophotometer+s spectrophotometry spectrophotometric fluorimetry
    fluorometer+s fluorescence fluorescent fluorophore+s chromophore+s auxochrome+s luminescence chemiluminescence
    chemiluminescent phosphorescence phosphorescent voltammetry voltammetric voltammogram+s potentiometry
    potentiometric amperometric coulometry conductometric gravimetric gravimetry calorimetric
    nmr crystallize+v crystallization recrystallize+v recrystallization sublimate+v sublime+v deliquescent
    hygroscopic efflorescent azeotrope+s azeotropic eutectic+s peritectic solvate+s solvation desolvation
    solvolysis hydrolysis hydrolyse hydrolyze+v hydrolysed hydrolytic photolysis pyrolysis pyrolytic thermolysis
    electrolysis electrolytic electrolyte+s ozonolysis aminolysis alcoholysis
    nucleophile+s nucleophilic nucleophilicity electrophile+s electrophilic electrophilicity
    carbocation+s carbanion+s carbene+s nitrene+s ylide+s zwitterion+s zwitterionic oxocarbenium
    regioselective regioselectivity stereoselective stereoselectivity enantioselective enantioselectivity
    diastereoselective diastereoselectivity chemoselective chemoselectivity stereospecific stereocentre+s
    stereocenter+s stereochemistry stereochemical stereoisomer+s enantiomer+s enantiomeric enantiopure
    diastereomer+s diastereomeric diastereotopic enantiotopic epimer+s epimerize+v epimerization racemic
    racemate+s racemize+v racemization anomer+s anomeric mesomeric tautomer+s tautomeric tautomerism
    tautomerize+v conformer+s conformational rotamer+s atropisomer+s regioisomer+s isomerize+v isomerization
    chirality prochiral homochiral axial equatorial eclipsed staggered gauche anti syn
    cis trans cis-trans endo exo
    aromatic aromaticity antiaromatic antiaromaticity nonaromatic heteroaromatic heteroaryl aryl+s arene+s
    alkyl+s alkane+s alkene+s alkyne+s alkoxide+s alkoxy alkylate+v alkylation dealkylation
    acyl+s acylate+v acylation deacylation acetylate+v acetylation deacetylation
    methylate+v methylation demethylation hydroxylate+v hydroxylation dehydroxylation
    halogenate+v halogenation dehalogenation chlorinate+v chlorination fluorinate+v fluorination
    brominate+v bromination iodinate+v iodination nitrate+v nitration sulfonate+v sulfonation sulphonation
    hydrogenate+v hydrogenation dehydrogenation dehydrogenate+v protonate+v protonation deprotonate+v deprotonation
    carboxylate+v carboxylation decarboxylate+v decarboxylation esterify esterified esterification transesterification
    saponify saponified saponification amidation amination deamination oxidant+s reductant+s
    oxidize+v oxidizer+s reoxidize+v redox electrochemical electrochemistry electrochemically
    photochemical photochemistry photocatalyst+s photocatalysis photocatalytic photoredox photoinitiator+s
    organometallic+s organocatalysis organocatalyst+s organocatalytic organolithium organomagnesium organozinc
    organoboron organocopper organosilicon grignard wittig suzuki heck stille sonogashira negishi buchwald-hartwig
    diels-alder friedel-crafts claisen aldol+s michael mannich baeyer-villiger swern dess-martin mitsunobu
    retrosynthesis retrosynthetic synthon+s cycloaddition+s cycloadduct+s electrocyclic sigmatropic pericyclic
    metathesis olefin+s olefinic polyolefin+s polymerize+v polymerization depolymerize+v depolymerization
    copolymer+s copolymerize+v copolymerization homopolymer+s oligomer+s oligomeric oligomerize+v
    monomer+s monomeric dimer+s dimeric dimerize+v dimerization trimer+s trimeric tetramer+s tetrameric
    dendrimer+s macrocycle+s macrocyclic crosslink+v crosslinker+s thermoset+s thermoplastic+s elastomer+s elastomeric
    ligand+s ligation multidentate bidentate tridentate monodentate chelate+v chelation chelator+s
    hapticity metallocene+s ferrocene ruthenocene metallacycle+s metalloenzyme+s
    lanthanide+s actinide+s chalcogen+s chalcogenide+s pnictogen+s pnictide+s halide+s pseudohalide+s
    hydride+s deuteride+s borane+s carborane+s silane+s siloxane+s silicone+s germane stannane
    zeolite+s perovskite+s spinel+s
    carbonyl+s carboxyl+s hydroxyl+s sulfonyl+s sulfhydryl+s phosphoryl+s acyl+s benzyl+s phenyl+s methyl+s ethyl+s vinyl+s allyl+s
    orbital+s hybridize+v hybridization sp2 sp3 homo lumo antibonding nonbonding pi-bond sigma-bond
    electronegativity electronegative electropositive polarizability inductive mesomeric hyperconjugation
    resonance delocalize+v delocalization
    pka pkb ka kb ksp ph poh buffer+s buffered amphoteric amphiprotic
    exergonic endergonic exothermic endothermic enthalpic entropic
    arrhenius eyring hammett hückel huckel lewis brønsted bronsted lowry
    catalyse catalyze+v catalysis catalytic catalytically autocatalytic biocatalysis biocatalyst+s
    heterogeneous homogeneous adsorbate+s adsorbent+s adsorb+v adsorption desorb+v desorption chemisorption
    physisorption
    nanoparticle+s nanocrystal+s nanocluster+s colloid+s colloidal micelle+s micellar surfactant+s
    emulsifier+s emulsify emulsified liposome+s vesicle+s
    mol mole+s millimole+s micromole+s nanomole+s millimolar micromolar nanomolar picomolar
    molar molal
    reflux refluxed refluxing quench+v workup+s rotavap+s rotovap+s schlenk glovebox+s fumehood+s
    büchner buchner erlenmeyer+s
    isotope+s isotopic isotopically deuterate+v deuterated deuteration tritiated
    allotrope+s allotropic
    chiral achiral stereogenic substituent+s heteroatom+s interconvert+v interconversion multiplet+s intermolecular intramolecular dihedral anisotropic isotropic inequivalent inequivalence
    levorotatory dextrorotatory polarimeter+s polarimetry atropisomerism dissymmetric scalemic homochirality heterochiral enantioenriched meso helicene+s
    ortho meta para ipso triflate+s mesylate+s tosylate+s pivalate+s carbamate+s tartrate+s diazonium transmetallation transmetalation organopalladium organonickel organotin
    functionalize+v functionalization transamidation heteronuclear homonuclear deuterochloroform glycosidic kcal kda dalton+s ppm ppb benchtop
  `,
  parts: {
    prefixes: `
      di tri tetra penta hexa hepta octa nona deca undeca dodeca bis tris tetrakis mono poly
      cyclo bicyclo spiro iso neo tert sec
      chloro bromo iodo fluoro nitro nitroso amino imino hydroxy oxo carboxy cyano isocyano thio mercapto sulfo sulfanyl
      methoxy ethoxy propoxy butoxy phenoxy benzyloxy acetoxy formyl acetyl benzoyl
      methyl ethyl propyl butyl pentyl hexyl heptyl octyl nonyl decyl isopropyl vinyl allyl propargyl phenyl benzyl
      tolyl naphthyl trityl mesityl tosyl mesyl triflyl boc fmoc trimethylsilyl silyl
      hydro dihydro tetrahydro perhydro dehydro deoxy anhydro
      aza oxa thia phospha sila bora
      carb carbo organo keto
      chlor brom iod fluor
    `,
    roots: `
      meth eth prop but pent hex hept oct non dec undec dodec tridec icos
      benz benzo naphth naphthal anthr anthrac phenanthr pyr pyrid pyrrol pyrrolid pyraz pyrimid pyran pyridaz
      furan fur thiophen thiazol oxazol imidazol triazol tetrazol indol quinolin isoquinolin purin pteridin
      piperid piperazin morpholin azepin azirid oxiran oxetan
      phen phenol tolu xylen styren cumen anil
      glycol glycer acet acetic form formic propion butyr valer capro lact oxal malon succin glutar adip
      benzoic phthal salicyl cinnam
      carboxyl hydroxyl carbonyl sulfonyl sulfinyl phosphoryl nitril azid diazo hydrazin hydrazon oxim
      amid imid amin ammon azo
      sulf sulph phosph sil bor ars selen tellur
      ferr cupr argent aur plumb stann pallad platin rhod ruthen irid osm nickel cobalt zinc lithi magnesi titan zircon
      citr mal pyruv fumar oxaloacet glycerald
    `,
    suffixes: `
      ane ene yne an en yn diene triene diyne
      ol diol triol al dial one dione trione oic oate ate ite ide ine amine amide imide nitrile
      ium onium ylium yl ylene ylidene idene ido
      ic ous oxide peroxide hydride
      ether ester ketone aldehyde
      ole
      ium ate
    `,
  },
  allows: [
    // Locants and stereodescriptors in a name: the letters between
    // hyphens in 2-methylpropan-1-ol, (E)-but-2-ene, N,N-dimethyl…
    (text, start, end) => {
      const before = text.slice(Math.max(0, start - 1), start);
      const after = text.slice(end, end + 1);
      const word = text.slice(start, end);
      return (before === "-" || after === "-") && /^[a-z]{1,4}$/.test(word) && /^(?:an|en|yn|ol|al|one|oic|ene|yne|ane|amine|amide|yl)$/.test(word);
    },
  ],
};

export default pack;
