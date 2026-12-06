// Data science and machine learning words: see word-packs.ts for how
// `words` is read.
import type { PackData } from "../word-packs";

const pack: PackData = {
  words: `
    dataset+s datapoint+s datastore+s datatype+s dataframe+s datasheet+s
    hyperparameter+s hyperparameterize+v metaparameter+s
    overfit+s overfitting overfitted underfit+s underfitting underfitted overparameterized overparametrized
    regularize+v regularizer+s regularization dropout+s
    backpropagate+v backpropagation backprop autograd autodiff
    minibatch+s microbatch+s batchnorm layernorm groupnorm
    optimizer+s adam adamw sgd rmsprop adagrad adadelta nesterov
    softmax+s argmax argmin logit+s logits sigmoid+s relu relus gelu gelus silu swish leaky
    tanh perceptron+s multilayer
    convolutional deconvolutional recurrent lstm lstms gru grus rnn rnns cnn cnns gan gans vae vaes mlp mlps
    transformer+s autoencoder+s autoregressive encoder-decoder seq2seq word2vec glove fasttext
    embedding+s embed+v unembedding
    tokenizer+s tokenize+v tokenization detokenize+v subword+s wordpiece bpe sentencepiece
    pretrain+v pretraining pretrained finetune+v fine-tune+v fine-tuning distillation distil+v distill+v
    quantize+v quantization dequantize+v prune+v pruning sparsity sparsify
    llm llms nlp gpt gpts bert roberta t5 llama mistral gemma
    multimodal unimodal cross-entropy crossentropy kl-divergence
    inference+s infer+v
    precision recall auc roc f1 mse rmse mae mape r2 iou bleu rouge perplexity perplexities
    accuracies
    classifier+s regressor+s clustering clusterer+s k-means kmeans dbscan hdbscan knn svm svms
    pca t-sne tsne umap lda nmf
    xgboost lightgbm catboost
    boosting bagging ensembling
    featurize+v featurization featurizer+s one-hot onehot
    imputation impute+v imputer+s
    upsample+v downsample+v oversample+v undersample+v resample+v resampling
    stratify stratified
    cross-validation crossvalidation holdout+s
    numpy scipy pandas polars matplotlib seaborn plotly scikit-learn scikit sklearn pytorch tensorflow keras jax
    huggingface onnx cuda cudnn tpu tpus gpu gpus
    jupyter ipython notebook+s colab
    etl elt dbt airflow dagster prefect spark pyspark hadoop hdfs databricks snowflake bigquery redshift
    parquet avro arrow orc feather
    datetime+s timestamp+s timeseries
    dashboarding
    bayes bayesian naive
    heteroscedasticity multicollinearity collinearity
    covariate+s confounder+s confounding
    reweight+v reweighting
    groundtruth labeled labelled relabel+v unlabeled unlabelled
    self-supervised semisupervised unsupervised
    retrain+v retraining
    explainability interpretability
    shap lime
    unpooling depthwise pointwise equivariant equivariance sublayer+s autoregressively prefill+v warmup+s spectrogram+s variational overtraining unigram+s bigram+s trigram+s n-gram+s atrous neocognitron dilated hyperscaler+s rematerialize+v rematerialization parallelizability misestimation preselect+v subsample+v subsampling
  `,
};

export default pack;
