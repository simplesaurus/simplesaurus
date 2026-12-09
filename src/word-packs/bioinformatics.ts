// Bioinformatics words: see word-packs.ts for how `words`, `parts` and
// `allows` are read. The field's own words are a list: sequencing and its
// chemistry, alignment and assembly, the tools people cite by name (BLAST,
// Bowtie, samtools, GATK), the file formats (FASTQ, BAM, VCF) and the
// databases. The molecules, genes and species it writes about are
// Biology's, so its parts and rules come from that pack.
import type { PackData } from "../word-packs";
import biology from "./biology";

const pack: PackData = {
  words: `
    bioinformatics bioinformatic bioinformatician+s computational genomics genomic+s proteomics proteomic metabolomics
    metabolomic transcriptomics transcriptomic epigenomics epigenomic metagenomics metagenomic metagenome+s
    metatranscriptomics phylogenomics phylogenomic pangenome+s pangenomic exome+s exomic interactome+s
    genome+s transcriptome+s proteome+s metabolome+s epigenome+s lipidome+s glycome+s
    multi-omics multiomics omics microbiome+s virome+s resistome+s secretome+s lipidomics glycomics
    sequencer+s resequencing resequence+v sequenceable genotyping genotype+v genotyper+s haplotype+s haplotyping
    phasing phased imputation imputed amplicon+s amplicons metabarcoding barcoding barcode+s
    nanopore+s minion promethion pacbio illumina hiseq novaseq miseq nextseq iontorrent ont smrt hifi
    paired-end single-end mate-pair readout+s basecalling basecaller+s basecall+v demultiplex+v demultiplexing
    multiplexed adapter+s adaptor+s trimming trimmer+s deduplication deduplicate+v duplicates
    phred q-score+s quality-score+s
    k-mer+s kmer+s minimizer+s minimiser+s seed-and-extend
    aligner+s alignment+s realign+v realignment multiple-alignment msa msas pairwise
    mapper+s mappability mappable unmapped multimapped multimapping soft-clipped softclipped hardclipped
    contig+s scaffold+s scaffolding unitig+s supercontig+s n50 l50 n90 assembler+s de-novo denovo
    debruijn de-bruijn overlap-layout-consensus polishing polisher+s
    variant-calling variant-caller+s snv+s snp+s snps indel+s indels cnv+s cnvs structural-variant+s
    germline somatic heterozygous homozygous heterozygosity homozygosity hemizygous zygosity
    allele+s allelic biallelic multiallelic triallelic minor-allele maf
    gwas eqtl+s eqtls qtl+s qtls linkage-disequilibrium polygenic pleiotropy pleiotropic
    annotation+s annotate+v annotator+s reannotate+v reannotation orthologue+s ortholog+s orthology orthologous
    paralogue+s paralog+s paralogy paralogous homologue+s homolog+s homology xenolog+s synteny syntenic
    phylogeny phylogenies phylogenetic+s phylogenetically cladistics clade+s cladogram+s dendrogram+s
    bootstrap+v bootstrapped maximum-likelihood parsimony neighbour-joining neighbor-joining upgma
    substitution-model+s gtr hky jc69 coalescent coalescence
    motif+s motifs pssm+s pwm+s hmm+s hmms profile-hmm
    blast blastn blastp blastx tblastn tblastx psi-blast diamond mmseqs mmseqs2 hmmer jackhmmer hhblits hhpred
    bowtie bowtie2 bwa bwa-mem minimap2 hisat2 star salmon kallisto stringtie cufflinks tophat
    samtools bcftools bedtools htslib picard gatk freebayes deepvariant strelka mutect mutect2 varscan
    fastqc multiqc trimmomatic cutadapt fastp spades megahit canu flye hifiasm velvet trinity quast busco
    prokka bakta augustus maker interproscan pfam eggnog kraken kraken2 bracken metaphlan humann qiime qiime2 dada2
    mafft muscle clustal clustalw clustalo t-coffee mega iqtree iq-tree raxml raxml-ng mrbayes beast phyml fasttree
    deseq deseq2 edger limma voom seurat scanpy cellranger alphafold alphafold2 rosetta pymol chimerax modeller
    snakemake nextflow galaxy bioconductor bioconda biopython bioperl biojava cytoscape igv ucsc ensembl
    fasta fastq fastqs sam bam bams cram crams vcf vcfs bcf gff gff3 gtf bed bedgraph bigwig bigbed wig
    genbank embl newick nexus phylip stockholm mmcif pdbx
    ncbi refseq genbank uniprot uniprotkb swiss-prot swissprot trembl pdb rcsb ebi ddbj sra ena geo arrayexpress
    kegg reactome go-term+s gene-ontology dbsnp clinvar gnomad cosmic tcga encode gtex hapmap
    accession+s
    rna-seq rnaseq chip-seq chipseq atac-seq atacseq hi-c hic scrna-seq scrnaseq single-cell snrna-seq
    methyl-seq bisulfite bisulphite wgs wes wgbs cite-seq spatial-omics
    transcript+s isoform+s splice-variant+s spliced unspliced exon+s intron+s intronic exonic utr+s utrs
    cpg cpgs promoter+s enhancer+s orf+s orfs codon+s anticodon+s
    read-depth coverage+s pileup+s
    tpm fpkm rpkm cpm logfc log2fc fdr fdrs bonferroni benjamini-hochberg q-value+s p-value+s
    normalise+v normalize+v normalization normalisation batch-effect+s
    upregulated downregulated upregulation downregulation differentially
    enrichment gsea overrepresentation
    clustering umap tsne t-sne pca leiden louvain pseudotime trajectory trajectories
    docking redocking molecular-dynamics md-simulation+s rmsd rmsf plddt tm-score
    in-silico insilico in-vitro in-vivo
    pipeline+s workflow+s containerised containerized
  `,
  // (Biology has both: spread so that neither is written as undefined.)
  ...(biology.parts && { parts: biology.parts }),
  ...(biology.allows && { allows: biology.allows }),
};

export default pack;
