// Physics words: see word-packs.ts for how `words` and `parts` are read.
import type { PackData } from "../word-packs";

const pack: PackData = {
  words: `
    boson+s fermion+s fermionic bosonic hadron+s hadronic hadronize+v hadronization lepton+s leptonic baryon+s baryonic
    meson+s mesonic quark+s antiquark+s gluon+s gluonic photon+s photonic graviton+s gravitino+s muon+s muonic antimuon+s
    pion+s pionic kaon+s tauon+s neutrino+s antineutrino+s neutralino+s chargino+s axion+s axionic tachyon+s tachyonic
    positron+s positronium antiproton+s antineutron+s antiparticle+s antimatter hyperon+s nucleon+s nucleonic
    quasiparticle+s phonon+s phononic magnon+s plasmon+s plasmonic polariton+s exciton+s excitonic polaron+s roton+s
    anyon+s anyonic skyrmion+s soliton+s solitonic instanton+s monopole+s dyon+s inflaton+s dilaton+s majorana
    wimp+s squark+s slepton+s sfermion+s photino+s gaugino+s higgsino+s preon+s parton+s partonic glueball+s
    pentaquark+s tetraquark+s diquark+s quarkonium charmonium bottomonium onium
    lagrangian+s hamiltonian+s hermitian antihermitian unitarity nonunitary eigenstate+s eigenvalue+s eigenvector+s
    eigenfunction+s eigenmode+s eigenenergy eigenenergies eigenbasis eigenspectrum wavefunction+s wavepacket+s wavevector+s
    wavenumber+s wavefront+s wavelength+s waveguide+s observable+s commutator+s anticommutator+s anticommute+v
    noncommutative superposition+s decoherence decohere+v entanglement disentangle+v qubit+s qutrit+s qudit+s
    ket+s bra+s braket+s bracket spinor+s spinorial bispinor+s tensor+s tensorial pseudotensor+s pseudoscalar+s
    pseudovector+s isospin hypercharge+s helicity helicities chirality chiralities chiral achiral spacetime+s
    spacelike timelike lightlike lightcone+s worldline+s worldsheet+s metric+s metrical geodesic+s geodesy
    christoffel affine diffeomorphism+s diffeomorphic covariant covariance contravariant lorentzian minkowskian
    riemannian pseudoriemannian schwarzschild kerr ergosphere+s ergoregion+s blueshift+s redshift+s redshifted blueshifted
    redshifting gravitational gravitationally graviton gravitomagnetic gravitomagnetism frame-dragging
    renormalize+v renormalization renormalizable nonrenormalizable regularize+v regularization dimensional
    perturbative nonperturbative perturbatively feynman diagrammatic propagator+s vertices vertex loop+s
    multiloop tree-level counterterm+s divergence+s divergent infrared ultraviolet unitarize+v
    gauge+s gauged ungauged nonabelian abelian chromodynamics electrodynamics electroweak electromagnetism
    electrostatic+s electrostatics magnetostatic+s magnetostatics magnetohydrodynamic+s magnetohydrodynamics
    hydrodynamic+s aerodynamic+s thermodynamic+s thermodynamical thermodynamically thermalize+v thermalization
    nonequilibrium equipartition ergodic ergodicity nonergodic microstate+s macrostate+s microcanonical
    grand-canonical boltzmann partition+s enthalpy enthalpies entropic isentropic isobaric isochoric isothermal
    isothermally adiabatic adiabatically adiabat+s diabatic quasistatic quasistatically polytropic
    superfluid+s superfluidity superconductor+s superconducting superconductivity supersolid+s supercurrent+s
    ferromagnet+s ferromagnetic ferromagnetism antiferromagnet+s antiferromagnetic antiferromagnetism ferrimagnetic
    paramagnet+s paramagnetic paramagnetism diamagnet+s diamagnetic diamagnetism magnetization magnetize+v
    magnetoresistance magnetostriction piezoelectric piezoelectricity pyroelectric ferroelectric ferroelectricity
    dielectric+s permittivity permittivities permeability susceptibility susceptibilities polarizability
    polarizabilities birefringence birefringent dichroism dichroic photoelectric photoemission photoexcitation
    photoionization photodetector+s photodiode+s photomultiplier+s photovoltaic+s photocurrent+s photoconductive
    semiconductor+s semiconducting bandgap+s bandstructure+s superlattice+s heterostructure+s heterojunction+s
    quantum-well dopant+s doping nanowire+s nanotube+s graphene fullerene+s nanostructure+s metamaterial+s
    topological topologically quasicrystal+s quasicrystalline crystallography crystallographic brillouin
    reciprocal bravais lattice+s sublattice+s interstitial+s vacancy vacancies dislocation+s
    fermi bose bose-einstein condensate+s degeneracy degeneracies nondegenerate
    spectroscopy spectroscopic spectrometer+s spectrometry spectrograph+s spectrogram+s interferometer+s
    interferometry interferometric diffractometer+s diffraction diffractive collimator+s collimate+v
    monochromator+s monochromatic polarimeter+s polarimetry calorimeter+s calorimetry calorimetric
    scintillator+s scintillation bolometer+s bolometric magnetometer+s magnetometry dosimeter+s dosimetry
    cyclotron+s synchrotron+s betatron+s undulator+s wiggler+s klystron+s magnetron+s gyrotron+s
    tokamak+s stellarator+s inertial confinement plasma+s plasmas debye
    luminosity luminosities nucleosynthesis baryogenesis leptogenesis inflationary cosmological cosmologically
    cosmologist+s astrophysics astrophysical astrophysicist+s astroparticle exoplanet+s exoplanetary protostar+s
    protoplanetary protostellar circumstellar interstellar intergalactic extragalactic magnetar+s pulsar+s quasar+s
    blazar+s supernova supernovae supernovas hypernova+s kilonova kilonovae nova novae
    neutron-star accretion accrete+v perihelion aphelion periapsis apoapsis perigee apogee ecliptic
    heliocentric geocentric heliosphere heliopause magnetosphere+s magnetospheric ionosphere+s ionospheric
    parsec+s kiloparsec+s megaparsec+s gigaparsec+s lightyear+s
    microlensing multimessenger gravitational-wave interferometer
    attosecond+s femtosecond+s picosecond+s nanosecond+s femtometre+s femtometer+s attometre+s
    electronvolt+s kiloelectronvolt+s megaelectronvolt+s gigaelectronvolt+s teraelectronvolt+s
    millikelvin microkelvin nanokelvin kilotesla millitesla microtesla nanotesla gauss
    angstrom+s ångström+s barn+s millibarn+s femtobarn+s picobarn+s
    unpolarized depolarize+v depolarization linearize+v linearization nonlinearity nonlinearities
    anharmonic anharmonicity harmonicity eikonal paraxial evanescent nonradiative radiative
    bremsstrahlung cherenkov čerenkov compton thomson rayleigh mie raman brillouin
    hamilton-jacobi lagrange euler-lagrange noether noetherian poisson liouville liouvillian
    hilbert fock bogoliubov hartree hartree-fock schrödinger schrodinger heisenberg pauli dirac
    klein-gordon yang-mills higgs goldstone nambu-goldstone kaluza-klein holographic holography
    supersymmetry supersymmetric supergravity superstring+s superspace brane+s branes multiverse+s
    cosmic inflaton reheating preheating darkmatter quintessence
    microwave+s submillimetre submillimeter terahertz gigahertz megahertz kilohertz
    optomechanics optomechanical cavity-qed nanophotonics nanophotonic plasmonics spintronics spintronic
    magnonics valleytronics photonics optoelectronic+s optoelectronics
    ultracold ultrafast ultrarelativistic nonrelativistic relativistic relativistically superluminal subluminal
    collider+s accelerator+s beamline+s luminosity hadronic electroproduction photoproduction
    neutronic fissile fissionable nuclide+s radionuclide+s isotopic isotopologue+s isomeric
    radioactivity radioactively radiogenic beta-decay alpha-decay halflife halflives
    moderator+s neutron+s thermalized fusion fission
    viscosity viscosities viscous inviscid irrotational incompressible incompressibility compressible
    turbulence turbulent laminar vorticity vortices vortex+s reynolds navier-stokes bernoulli
    precession precess+v nutation libration+s gyroscopic gyroscope+s
    rotational rotationally translational vibrational vibronic rovibrational
    kinematic+s kinematical dynamical dynamically statics elastodynamics
    tribology tribological rheology rheological
    massless multiplet+s adjoint+s semiclassical discretize+v discretization pointlike antifermion+s invariance+s invariant+s eightfold anticolour anticolor colourless colorless quartic collinear
  `,
};

export default pack;
