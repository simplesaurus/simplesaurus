// Biology words: see word-packs.ts for how `words`, `parts` and `allows`
// are read. Biology needs all three: a list for the everyday vocabulary;
// parts for enzymes and molecules (phospho + fructo + kinase, deoxy + ribo +
// nucleotide, glycosyl + transfer + ase), which no list could hold; and a
// rule for species names, which are Latin and come in pairs (Saccharomyces
// cerevisiae, E. coli).
import { wordAfter, wordBefore, type PackData } from "../word-packs";

/** Endings a species' second name (its epithet) has: Latin and Greek
 *  adjectives and genitives (coli, sapiens, melanogaster, elegans,
 *  thaliana, aureus, cerevisiae, tuberculosis, pneumoniae). */
const EPITHET = /^\p{Ll}{3,}(?:a|ae|i|ii|us|um|is|es|ens|ans|ensis|oides|ica|icum|icus|ata|atus|atum|ana|anus|anum|ina|inus|osa|osus|alis|ale|ster|iae|orum|arum|ix|ax|ex|or|on|um)$/u;

/** A genus: a capitalised word, or its first letter and a full stop (E.). */
const GENUS = /^(?:\p{Lu}\p{Ll}{2,}|\p{Lu}\.)$/u;

const pack: PackData = {
  words: `
    mitochondrion mitochondria mitochondrial chloroplast+s chloroplastic plastid+s organelle+s cytoplasm+s cytoplasmic
    cytosol+s cytosolic nucleoplasm nucleolus nucleoli nucleolar endoplasmic reticulum reticula golgi lysosome+s lysosomal
    peroxisome+s peroxisomal endosome+s endosomal autophagosome+s phagosome+s ribosome+s ribosomal proteasome+s
    proteasomal spliceosome+s nucleosome+s centrosome+s centriole+s cilium cilia ciliary flagellum flagella flagellar
    microtubule+s microfilament+s cytoskeleton+s cytoskeletal kinetochore+s centromere+s centromeric telomere+s
    telomeric telomerase chromatid+s chromatin chromosomal chromosome+s heterochromatin euchromatin
    mitosis mitotic meiosis meiotic cytokinesis karyokinesis interphase prophase prometaphase metaphase anaphase
    telophase apoptosis apoptotic necroptosis pyroptosis ferroptosis autophagy autophagic mitophagy xenophagy pexophagy lipophagy senescence senescent
    endocytosis endocytic exocytosis exocytic phagocytosis phagocytic pinocytosis transcytosis
    eukaryote+s eukaryotic prokaryote+s prokaryotic archaea archaeon archaeal bacterium bacteria bacterial
    bacteriophage+s phage+s prophage+s virion+s viral capsid+s viroid+s prion+s plasmid+s episome+s transposon+s
    retrotransposon+s retrovirus+s retroviral lentivirus+s lentiviral adenovirus+s adenoviral coronavirus+s
    genome+s genomic genomics transcriptome+s transcriptomic transcriptomics proteome+s proteomic proteomics
    metabolome+s metabolomic metabolomics epigenome+s epigenomic epigenetic epigenetics microbiome+s microbiota
    metagenome+s metagenomic metagenomics interactome+s connectome+s exome+s exomes phenome+s lipidome lipidomics
    glycome glycomics multiomics multi-omics bioinformatics bioinformatic bioinformatician+s
    genotype+v genotypic phenotype+v phenotypic allele+s allelic homozygous heterozygous hemizygous homozygote+s
    heterozygote+s zygote+s zygotic haploid diploid triploid polyploid polyploidy aneuploid aneuploidy euploid
    haplotype+s haplogroup+s heritability heritable epistasis epistatic pleiotropy pleiotropic penetrance
    introgression introgress+v hybridize+v hybridization backcross+v outcross+v inbred inbreeding outbreeding
    transcription transcriptional transcriptionally posttranscriptional translational posttranslational
    cotranslational exon+s exonic intron+s intronic promoter+s enhancer+s silencer+s operon+s codon+s anticodon+s
    polyadenylation polyadenylate+v splice+v splicing transcript+s isoform+s orthologue+s ortholog+s orthologous
    paralogue+s paralog+s paralogous homologue+s homolog+s homologous xenolog+s
    mrna mrnas trna trnas rrna rrnas mirna mirnas sirna sirnas lncrna lncrnas snrna snorna crispr crisprs
    knockout+s knockdown+s knock-in+s transgene+s transgenic transfect+v transfection transduce+v transduction
    electroporation electroporate+v mutagenesis mutagenic mutagen+s nonsense missense frameshift+s indel+s
    polymerase+s ligase+s helicase+s topoisomerase+s gyrase primase nuclease+s endonuclease+s exonuclease+s
    transcriptase+s recombinase+s integrase+s protease+s peptidase+s kinase+s phosphatase+s
    amplicon+s primer+s qpcr rt-pcr pcr microarray+s sequencer+s resequence+v resequencing
    ligand+s receptor+s agonist+s antagonist+s antagonistic coreceptor+s chemokine+s cytokine+s interleukin+s
    interferon+s lymphocyte+s leukocyte+s monocyte+s macrophage+s neutrophil+s eosinophil+s basophil+s
    erythrocyte+s thrombocyte+s megakaryocyte+s granulocyte+s dendritic antigen+s antigenic immunogen+s immunogenic
    immunogenicity antibody antibodies immunoglobulin+s epitope+s paratope+s opsonize+v opsonization
    complement phagocyte+s cytotoxic cytotoxicity cytolysis
    neuron+s neuronal interneuron+s glia glial astrocyte+s oligodendrocyte+s microglia microglial synapse+s
    synaptic presynaptic postsynaptic dendrite+s axon+s axonal neurotransmitter+s neuromodulator+s
    neuropeptide+s myelin myelinated unmyelinated myelinate+v demyelination
    photosynthesis photosynthetic photosynthesize+v photosystem+s chlorophyll+s carotenoid+s thylakoid+s stroma
    grana granum rubisco calvin chemiosmosis chemiosmotic glycolysis glycolytic gluconeogenesis glycogenolysis
    glycogenesis lipolysis lipogenesis ketogenesis beta-oxidation fermentation fermentative
    krebs citric oxidative phosphorylation phosphorylate+v dephosphorylate+v dephosphorylation autophosphorylation
    ubiquitin ubiquitinate+v ubiquitination ubiquitylation sumoylation glycosylate+v glycosylation acetylation
    methylation demethylation
    amino nucleotide+s nucleoside+s deoxynucleotide+s ribonucleotide+s deoxyribonucleotide+s oligonucleotide+s
    polypeptide+s oligopeptide+s dipeptide+s tripeptide+s peptidoglycan+s glycoprotein+s lipoprotein+s
    proteoglycan+s glycosaminoglycan+s glycolipid+s phospholipid+s sphingolipid+s triglyceride+s
    cholesterol sterol+s steroid+s steroidal hormone+s hormonal
    adenine guanine cytosine thymine uracil purine+s pyrimidine+s
    alanine arginine asparagine aspartate cysteine glutamate glutamine glycine histidine isoleucine leucine lysine
    methionine phenylalanine proline serine threonine tryptophan tyrosine valine selenocysteine pyrrolysine
    taxon taxa taxonomic taxonomically taxonomy taxonomist+s phylogeny phylogenies phylogenetic phylogenetics
    phylogenomic phylogenomics cladistic+s cladistics clade+s monophyletic paraphyletic polyphyletic
    phylum phyla subphylum subphyla genus genera subgenus subgenera species subspecies congener+s conspecific+s
    heterospecific+s sympatric allopatric parapatric speciation speciate+v cryptic
    ecosystem+s biome+s biota biotic abiotic trophic autotroph+s autotrophic heterotroph+s heterotrophic
    chemotroph+s chemotrophic phototroph+s phototrophic saprotroph+s saprotrophic detritivore+s
    herbivore+s herbivorous carnivore+s carnivorous omnivore+s omnivorous insectivore+s frugivore+s frugivorous
    planktivorous piscivore+s piscivorous zooplankton phytoplankton plankton+s planktonic benthic pelagic
    littoral riparian intertidal mycorrhiza mycorrhizae mycorrhizal symbiont+s symbiotic endosymbiont+s
    endosymbiosis mutualism mutualistic commensal+s commensalism parasitism parasitoid+s
    metapopulation+s demography demographic fecundity
    angiosperm+s gymnosperm+s bryophyte+s pteridophyte+s monocot+s dicot+s eudicot+s cotyledon+s
    xylem phloem stomata stoma stomatal meristem+s meristematic cambium apical rhizome+s rhizosphere
    auxin+s gibberellin+s cytokinin+s abscisic ethylene
    invertebrate+s vertebrate+s chordate+s arthropod+s crustacean+s cnidarian+s echinoderm+s annelid+s
    nematode+s platyhelminth+s mollusc+s mollusk+s cephalopod+s gastropod+s bivalve+s teleost+s
    amniote+s tetrapod+s
    embryo+s embryonic embryogenesis gastrulation gastrula blastula blastocyst+s morula neurulation
    organogenesis morphogenesis morphogen+s ectoderm ectodermal endoderm endodermal mesoderm mesodermal
    pluripotent pluripotency totipotent multipotent stem-cell
    in vitro in vivo ex vivo in situ in silico
    sp spp ssp cf
  `,
  parts: {
    prefixes: `
      phospho dephospho deoxy oxy hydroxy amino nitro methyl acetyl glycosyl glucosyl galactosyl fucosyl mannosyl
      sialyl ribosyl adenylyl uridylyl prenyl farnesyl geranylgeranyl palmitoyl myristoyl ubiquityl
      di tri tetra poly oligo mono
      endo exo auto trans co de re
      anti pro
      cyto cyt chromo micro macro meso
      neuro immuno hemato haemato onco cardio myo osteo chondro
      glyco gluco galacto fructo manno ribo xylo arabino lacto malto
      lipo phospholipo sphingo lyso
      nucleo ribonucleo deoxyribonucleo
      apo holo
    `,
    roots: `
      kin phosph glyc gluc fruct galact mann sacchar lact malt suc
      prote protein peptid amin acyl acetyl lip ester amid aden guan cyt thym ur
      nucle nucleot nucleos rib ribonucle deoxyribonucle
      transfer transferase isomer mut syn synth synthet reduct oxid dehydrogen hydrogen carboxyl
      lys ligat clav cleav polymer
      gen genes genesis lysis lytic
      phag troph cyt blast plasm som zym
    `,
    suffixes: `
      ase ases ose oses ide ides ine ate ates yl
      some somes plast plasts cyte cytes blast blasts phage phages
      genic genesis lysis lytic trophic phil philic phobic
    `,
  },
  allows: [
    // An abbreviated genus: the "E." of "E. coli".
    (text, start, end) => GENUS.test(text.slice(start, end)) && text.slice(start, end).endsWith(".") && EPITHET.test(wordAfter(text, end) ?? ""),
    // A genus, then its epithet: either of the pair.
    (text, start, end) => {
      const word = text.slice(start, end);
      if (/^\p{Lu}/u.test(word)) return EPITHET.test(wordAfter(text, end) ?? "");
      const genus = wordBefore(text, start);
      return !!genus && GENUS.test(genus) && EPITHET.test(word);
    },
  ],
};

export default pack;
