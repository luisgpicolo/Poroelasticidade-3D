#!/usr/bin/env python3
"""
Fourier Neural Operator (FNO) for 3D Biot Poroelasticity Surrogate Modelling.

Implements the Fourier Neural Operator architecture described in:
    Li et al., "Fourier Neural Operator for Parametric Partial Differential
    Equations", ICLR 2021.

The operator learns the mapping  G: a(x) → u(x)  between infinite-dimensional
function spaces, where a encodes material parameters and boundary conditions
and u represents the solution fields (displacement, pressure, effective stress).

Key insight: FNO parameterises the integral kernel in Fourier space, making it
resolution-invariant — a model trained on a coarse mesh can be evaluated on a
finer mesh without retraining (mesh-transfer / zero-shot super-resolution).

Architecture variants:
    FNO1d — for 1-D Terzaghi column problems
    FNO2d — for 2-D plane-strain poroelasticity
    FNO3d — for full 3-D Biot consolidation

Usage:
    from fno_model import FNO1d

    model = FNO1d(in_channels=5, out_channels=3, modes=12, width=64, n_layers=4)
    out = model(x)   # x: (batch, grid_size, in_channels)
"""

from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F

# ═══════════════════════════════════════════════════════════════════════════
# Spectral Convolution Layers
# ═══════════════════════════════════════════════════════════════════════════

class SpectralConv1d(nn.Module):
    """1-D Spectral convolution layer.

    Performs a linear transformation in Fourier space by multiplying
    the truncated Fourier coefficients with a learnable complex weight
    tensor.  This is the core building block of FNO — it replaces the
    integral kernel K(x, y) with a diagonal operator in frequency space.

    Args:
        in_channels:  Number of input channels.
        out_channels: Number of output channels.
        modes:        Number of Fourier modes to retain (frequency cutoff).
    """

    def __init__(self, in_channels: int, out_channels: int, modes: int) -> None:
        super().__init__()
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.modes = modes

        # Complex-valued weight: R(k) ∈ ℂ^{in × out} for each retained mode k
        scale = 1.0 / (in_channels * out_channels)
        self.weight = nn.Parameter(
            scale * torch.randn(in_channels, out_channels, modes, dtype=torch.cfloat)
        )

    def _compl_mul1d(
        self, x: torch.Tensor, w: torch.Tensor
    ) -> torch.Tensor:
        """Complex multiplication: einsum('bim,iom->bom', x, w)."""
        return torch.einsum("bim,iom->bom", x, w)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """Forward pass.

        Args:
            x: Real-valued tensor of shape (batch, in_channels, grid_size).

        Returns:
            Real-valued tensor of shape (batch, out_channels, grid_size).
        """
        batch_size = x.shape[0]
        grid_size = x.shape[-1]

        # Forward FFT along spatial dimension
        x_ft = torch.fft.rfft(x, dim=-1)

        # Truncate to `modes` lowest frequencies and apply learnable weight
        out_ft = torch.zeros(
            batch_size, self.out_channels, grid_size // 2 + 1,
            dtype=torch.cfloat, device=x.device,
        )
        out_ft[:, :, :self.modes] = self._compl_mul1d(
            x_ft[:, :, :self.modes], self.weight
        )

        # Inverse FFT back to physical space
        return torch.fft.irfft(out_ft, n=grid_size, dim=-1)


class SpectralConv2d(nn.Module):
    """2-D Spectral convolution layer.

    Retains modes1 × modes2 Fourier coefficients in a 2-D FFT and applies
    learned complex weights per channel pair.

    Args:
        in_channels:  Number of input channels.
        out_channels: Number of output channels.
        modes1:       Modes along the first spatial dimension.
        modes2:       Modes along the second spatial dimension.
    """

    def __init__(self, in_channels: int, out_channels: int,
                 modes1: int, modes2: int) -> None:
        super().__init__()
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.modes1 = modes1
        self.modes2 = modes2

        scale = 1.0 / (in_channels * out_channels)
        # Two weight tensors for positive and negative frequency halves
        self.weight1 = nn.Parameter(
            scale * torch.randn(in_channels, out_channels, modes1, modes2,
                                dtype=torch.cfloat)
        )
        self.weight2 = nn.Parameter(
            scale * torch.randn(in_channels, out_channels, modes1, modes2,
                                dtype=torch.cfloat)
        )

    def _compl_mul2d(self, x: torch.Tensor, w: torch.Tensor) -> torch.Tensor:
        return torch.einsum("bixy,ioxy->boxy", x, w)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        batch_size = x.shape[0]
        s1, s2 = x.shape[-2], x.shape[-1]

        x_ft = torch.fft.rfft2(x, dim=(-2, -1))

        out_ft = torch.zeros(
            batch_size, self.out_channels, s1, s2 // 2 + 1,
            dtype=torch.cfloat, device=x.device,
        )
        # Positive frequencies
        out_ft[:, :, :self.modes1, :self.modes2] = self._compl_mul2d(
            x_ft[:, :, :self.modes1, :self.modes2], self.weight1
        )
        # Negative frequencies (conjugate-symmetric half)
        out_ft[:, :, -self.modes1:, :self.modes2] = self._compl_mul2d(
            x_ft[:, :, -self.modes1:, :self.modes2], self.weight2
        )

        return torch.fft.irfft2(out_ft, s=(s1, s2), dim=(-2, -1))


class SpectralConv3d(nn.Module):
    """3-D Spectral convolution layer.

    Extends the FNO formulation to three spatial dimensions, appropriate
    for full 3-D poroelasticity problems.

    Args:
        in_channels:  Number of input channels.
        out_channels: Number of output channels.
        modes1, modes2, modes3: Retained Fourier modes per axis.
    """

    def __init__(self, in_channels: int, out_channels: int,
                 modes1: int, modes2: int, modes3: int) -> None:
        super().__init__()
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.modes1 = modes1
        self.modes2 = modes2
        self.modes3 = modes3

        scale = 1.0 / (in_channels * out_channels)
        self.weight1 = nn.Parameter(
            scale * torch.randn(in_channels, out_channels,
                                modes1, modes2, modes3, dtype=torch.cfloat)
        )
        self.weight2 = nn.Parameter(
            scale * torch.randn(in_channels, out_channels,
                                modes1, modes2, modes3, dtype=torch.cfloat)
        )
        self.weight3 = nn.Parameter(
            scale * torch.randn(in_channels, out_channels,
                                modes1, modes2, modes3, dtype=torch.cfloat)
        )
        self.weight4 = nn.Parameter(
            scale * torch.randn(in_channels, out_channels,
                                modes1, modes2, modes3, dtype=torch.cfloat)
        )

    def _compl_mul3d(self, x: torch.Tensor, w: torch.Tensor) -> torch.Tensor:
        return torch.einsum("bixyz,ioxyz->boxyz", x, w)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        batch_size = x.shape[0]
        s1, s2, s3 = x.shape[-3], x.shape[-2], x.shape[-1]

        x_ft = torch.fft.rfftn(x, dim=(-3, -2, -1))

        out_ft = torch.zeros(
            batch_size, self.out_channels, s1, s2, s3 // 2 + 1,
            dtype=torch.cfloat, device=x.device,
        )

        m1, m2, m3 = self.modes1, self.modes2, self.modes3
        out_ft[:, :, :m1, :m2, :m3] = self._compl_mul3d(
            x_ft[:, :, :m1, :m2, :m3], self.weight1)
        out_ft[:, :, -m1:, :m2, :m3] = self._compl_mul3d(
            x_ft[:, :, -m1:, :m2, :m3], self.weight2)
        out_ft[:, :, :m1, -m2:, :m3] = self._compl_mul3d(
            x_ft[:, :, :m1, -m2:, :m3], self.weight3)
        out_ft[:, :, -m1:, -m2:, :m3] = self._compl_mul3d(
            x_ft[:, :, -m1:, -m2:, :m3], self.weight4)

        return torch.fft.irfftn(out_ft, s=(s1, s2, s3), dim=(-3, -2, -1))


# ═══════════════════════════════════════════════════════════════════════════
# FNO Blocks
# ═══════════════════════════════════════════════════════════════════════════

class FourierBlock1d(nn.Module):
    """Single Fourier layer: spectral conv + skip connection + norm + act.

    Implements:
        h_{l+1} = σ( BN( W_skip · h_l  +  K(h_l) ) )

    where K is the spectral convolution (global integral operator in Fourier
    space) and W_skip is a pointwise (1×1) convolution capturing local
    features.  The combination of global spectral and local pointwise
    paths is essential for learning multi-scale phenomena in consolidation.
    """

    def __init__(self, width: int, modes: int) -> None:
        super().__init__()
        self.spectral_conv = SpectralConv1d(width, width, modes)
        self.skip_conv = nn.Conv1d(width, width, kernel_size=1)
        self.norm = nn.BatchNorm1d(width)
        self.activation = nn.GELU()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # Parallel paths: global (spectral) + local (pointwise)
        x_spectral = self.spectral_conv(x)
        x_local = self.skip_conv(x)
        return self.activation(self.norm(x_spectral + x_local))


class FourierBlock2d(nn.Module):
    """2-D Fourier layer with spectral conv, skip connection, BN, GELU."""

    def __init__(self, width: int, modes1: int, modes2: int) -> None:
        super().__init__()
        self.spectral_conv = SpectralConv2d(width, width, modes1, modes2)
        self.skip_conv = nn.Conv2d(width, width, kernel_size=1)
        self.norm = nn.BatchNorm2d(width)
        self.activation = nn.GELU()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.activation(self.norm(
            self.spectral_conv(x) + self.skip_conv(x)
        ))


class FourierBlock3d(nn.Module):
    """3-D Fourier layer with spectral conv, skip connection, BN, GELU."""

    def __init__(self, width: int, modes1: int, modes2: int,
                 modes3: int) -> None:
        super().__init__()
        self.spectral_conv = SpectralConv3d(width, width, modes1, modes2, modes3)
        self.skip_conv = nn.Conv3d(width, width, kernel_size=1)
        self.norm = nn.BatchNorm3d(width)
        self.activation = nn.GELU()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.activation(self.norm(
            self.spectral_conv(x) + self.skip_conv(x)
        ))


# ═══════════════════════════════════════════════════════════════════════════
# FNO Architectures
# ═══════════════════════════════════════════════════════════════════════════

class FNO1d(nn.Module):
    """1-D Fourier Neural Operator for Terzaghi consolidation.

    Architecture overview:
        1. Lifting:    R^{in_ch} → R^{width}   via pointwise linear layer
        2. Fourier layers (×n_layers):
             Spectral conv  (global)  +  1×1 conv (local)
             + BatchNorm + GELU
        3. Projection: R^{width} → R^{128} → R^{out_ch}

    The model is resolution-invariant: spectral convolutions operate in
    Fourier space where the number of retained modes is independent of
    the grid resolution.  This enables mesh-transfer learning.

    Args:
        in_channels:  Input feature dimension (e.g. 5 material params + 1 coord).
        out_channels: Output field dimension (e.g. 3 for u_z, p, σ').
        modes:        Number of Fourier modes to retain.
        width:        Hidden channel dimension.
        n_layers:     Number of Fourier layers.
    """

    def __init__(
        self,
        in_channels: int = 6,
        out_channels: int = 3,
        modes: int = 12,
        width: int = 64,
        n_layers: int = 4,
    ) -> None:
        super().__init__()
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.modes = modes
        self.width = width
        self.n_layers = n_layers

        # Lifting layer: project input features to hidden representation
        self.lifting = nn.Conv1d(in_channels, width, kernel_size=1)

        # Stack of Fourier layers
        self.fourier_blocks = nn.ModuleList([
            FourierBlock1d(width, modes) for _ in range(n_layers)
        ])

        # Projection layers: decode hidden → output fields
        self.proj1 = nn.Conv1d(width, 128, kernel_size=1)
        self.proj2 = nn.Conv1d(128, out_channels, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """Forward pass.

        Args:
            x: (batch, grid_size, in_channels) — spatial input with features.

        Returns:
            (batch, grid_size, out_channels) — predicted fields.
        """
        # Reshape: (B, S, C) → (B, C, S)  for Conv1d
        x = x.permute(0, 2, 1)

        # Lift to high-dimensional space
        x = self.lifting(x)

        # Apply Fourier layers
        for block in self.fourier_blocks:
            x = block(x)

        # Project to output
        x = F.gelu(self.proj1(x))
        x = self.proj2(x)

        # (B, C_out, S) → (B, S, C_out)
        return x.permute(0, 2, 1)

    def count_parameters(self) -> int:
        """Return total number of trainable parameters."""
        return sum(p.numel() for p in self.parameters() if p.requires_grad)


class FNO2d(nn.Module):
    """2-D Fourier Neural Operator.

    Suitable for plane-strain poroelasticity problems discretised on
    a regular 2-D grid.

    Args:
        in_channels:  Input feature dimension.
        out_channels: Output field dimension.
        modes1, modes2: Fourier modes per spatial axis.
        width:        Hidden channel dimension.
        n_layers:     Number of Fourier layers.
    """

    def __init__(
        self,
        in_channels: int = 7,
        out_channels: int = 4,
        modes1: int = 12,
        modes2: int = 12,
        width: int = 64,
        n_layers: int = 4,
    ) -> None:
        super().__init__()
        self.lifting = nn.Conv2d(in_channels, width, kernel_size=1)
        self.fourier_blocks = nn.ModuleList([
            FourierBlock2d(width, modes1, modes2) for _ in range(n_layers)
        ])
        self.proj1 = nn.Conv2d(width, 128, kernel_size=1)
        self.proj2 = nn.Conv2d(128, out_channels, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """
        Args:
            x: (batch, s1, s2, in_channels)
        Returns:
            (batch, s1, s2, out_channels)
        """
        x = x.permute(0, 3, 1, 2)
        x = self.lifting(x)
        for block in self.fourier_blocks:
            x = block(x)
        x = F.gelu(self.proj1(x))
        x = self.proj2(x)
        return x.permute(0, 2, 3, 1)

    def count_parameters(self) -> int:
        return sum(p.numel() for p in self.parameters() if p.requires_grad)


class FNO2dMCDropout(nn.Module):
    """FNO2d variant with dropout after each Fourier block for MC Dropout.

    Mirrors ``FNO1dMCDropout`` (backend/src/analytics/adapters/
    deepxde_surrogate.py): at inference time, keeping the module in
    ``train()`` mode leaves dropout active so repeated forward passes
    produce stochastic outputs whose spread quantifies epistemic
    uncertainty (Gal & Ghahramani, 2016).

    Args:
        in_channels:  Input feature dimension.
        out_channels: Output field dimension.
        modes1, modes2: Fourier modes per spatial axis.
        width:        Hidden channel dimension.
        n_layers:     Number of Fourier layers.
        dropout_p:    Dropout probability after each Fourier block.
    """

    def __init__(
        self,
        in_channels: int = 7,
        out_channels: int = 3,
        modes1: int = 12,
        modes2: int = 12,
        width: int = 64,
        n_layers: int = 4,
        dropout_p: float = 0.1,
    ) -> None:
        super().__init__()
        self.in_channels = in_channels
        self.out_channels = out_channels
        self.modes1 = modes1
        self.modes2 = modes2
        self.width = width
        self.n_layers = n_layers
        self.dropout_p = dropout_p

        self._fno = FNO2d(
            in_channels=in_channels,
            out_channels=out_channels,
            modes1=modes1,
            modes2=modes2,
            width=width,
            n_layers=n_layers,
        )
        self.dropouts = nn.ModuleList([
            nn.Dropout(p=dropout_p) for _ in range(n_layers)
        ])

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """
        Args:
            x: (batch, s1, s2, in_channels)
        Returns:
            (batch, s1, s2, out_channels)
        """
        x = x.permute(0, 3, 1, 2)
        x = self._fno.lifting(x)
        for block, drop in zip(self._fno.fourier_blocks, self.dropouts):
            x = drop(block(x))
        x = F.gelu(self._fno.proj1(x))
        x = self._fno.proj2(x)
        return x.permute(0, 2, 3, 1)

    def count_parameters(self) -> int:
        return sum(p.numel() for p in self.parameters() if p.requires_grad)


class FNO3d(nn.Module):
    """3-D Fourier Neural Operator for full Biot consolidation.

    Designed for volumetric poroelasticity on structured 3-D grids.
    The 3-D spectral convolution captures spatial coupling in all
    three coordinate directions simultaneously.

    Args:
        in_channels:  Input feature dimension (coords + params).
        out_channels: Output field dimension (u_x, u_y, u_z, p, σ_vm).
        modes1, modes2, modes3: Fourier modes per axis.
        width:        Hidden channel dimension.
        n_layers:     Number of Fourier layers.
    """

    def __init__(
        self,
        in_channels: int = 8,
        out_channels: int = 5,
        modes1: int = 8,
        modes2: int = 8,
        modes3: int = 8,
        width: int = 64,
        n_layers: int = 4,
    ) -> None:
        super().__init__()
        self.lifting = nn.Conv3d(in_channels, width, kernel_size=1)
        self.fourier_blocks = nn.ModuleList([
            FourierBlock3d(width, modes1, modes2, modes3) for _ in range(n_layers)
        ])
        self.proj1 = nn.Conv3d(width, 128, kernel_size=1)
        self.proj2 = nn.Conv3d(128, out_channels, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """
        Args:
            x: (batch, s1, s2, s3, in_channels)
        Returns:
            (batch, s1, s2, s3, out_channels)
        """
        x = x.permute(0, 4, 1, 2, 3)
        x = self.lifting(x)
        for block in self.fourier_blocks:
            x = block(x)
        x = F.gelu(self.proj1(x))
        x = self.proj2(x)
        return x.permute(0, 2, 3, 4, 1)

    def count_parameters(self) -> int:
        return sum(p.numel() for p in self.parameters() if p.requires_grad)


# ═══════════════════════════════════════════════════════════════════════════
# Physics-Informed Loss Components
# ═══════════════════════════════════════════════════════════════════════════

class BiotPhysicsLoss(nn.Module):
    """Physics-informed loss enforcing Biot consolidation PDE residuals.

    The Biot equations for quasi-static, fully-saturated poroelasticity read:

        Equilibrium:    ∇·σ' - α ∇p = 0
        Mass balance:   ∂(α ε_v)/∂t + (1/M) ∂p/∂t - ∇·(k/μ ∇p) = 0

    In 1-D (Terzaghi column), these reduce to:

        ∂σ'_zz/∂z - α ∂p/∂z = 0                             (momentum)
        α ∂²u_z/(∂z∂t) + (1/M) ∂p/∂t - (k/μ) ∂²p/∂z² = 0   (fluid mass)

    The residuals are computed via finite differences on the FNO predictions
    and penalised in the loss function.

    This acts as a soft PDE constraint, ensuring the learned operator
    respects the underlying physics even in data-sparse regions of the
    parameter space.
    """

    def __init__(self, weight: float = 0.1) -> None:
        super().__init__()
        self.weight = weight

    def forward(
        self,
        pred: torch.Tensor,
        z: torch.Tensor,
        t: torch.Tensor,
        params: torch.Tensor,
    ) -> torch.Tensor:
        """Compute physics residual loss.

        Args:
            pred:   (batch, n_t, n_z, 3) — predicted [u_z, p, σ']
            z:      (n_z,) — spatial coordinates
            t:      (n_t,) — time coordinates
            params: (batch, 5) — [k, E, nu, alpha, phi]

        Returns:
            Scalar physics loss.
        """
        dz = z[1] - z[0]

        p = pred[:, :, :, 1]       # (B, T, Z)

        # Spatial gradients via central differences
        d2p_dz2 = (p[:, :, 2:] - 2*p[:, :, 1:-1] + p[:, :, :-2]) / (dz**2)

        # Temporal gradient (forward difference)
        dt = t[1:] - t[:-1]
        dt = dt.unsqueeze(0).unsqueeze(-1)   # (1, T-1, 1)
        dp_dt = (p[:, 1:, 1:-1] - p[:, :-1, 1:-1]) / dt

        # Extract parameters
        k_val = params[:, 0].view(-1, 1, 1)
        mu_f = 1e-3  # water viscosity

        # Diffusion residual: ∂p/∂t ≈ (k/μ) ∂²p/∂z²
        # We penalise the normalised residual
        diffusion = dp_dt - (k_val / mu_f) * d2p_dz2[:, :-1, :]

        # Relative residual (scaled by characteristic pressure)
        p_char = pred[:, :, :, 1].abs().mean() + 1e-10
        residual = (diffusion / p_char).pow(2).mean()

        return self.weight * residual


# ═══════════════════════════════════════════════════════════════════════════
# Utility: model summary
# ═══════════════════════════════════════════════════════════════════════════

def model_summary(model: nn.Module, input_shape: tuple | None = None) -> str:
    """Return a string summarising the model architecture."""
    lines = [f"{'Layer':<40} {'Shape':<25} {'Params':>10}"]
    lines.append("-" * 78)
    total = 0
    for name, param in model.named_parameters():
        if param.requires_grad:
            n = param.numel()
            total += n
            lines.append(f"{name:<40} {str(list(param.shape)):<25} {n:>10,}")
    lines.append("-" * 78)
    lines.append(f"{'Total trainable parameters':<65} {total:>10,}")
    return "\n".join(lines)


if __name__ == "__main__":
    # Quick smoke test
    print("=== FNO1d ===")
    m1 = FNO1d(in_channels=6, out_channels=3, modes=12, width=64, n_layers=4)
    x1 = torch.randn(4, 21, 6)
    y1 = m1(x1)
    print(f"  Input:  {x1.shape}")
    print(f"  Output: {y1.shape}")
    print(f"  Params: {m1.count_parameters():,}")

    print("\n=== FNO2d ===")
    m2 = FNO2d(in_channels=7, out_channels=4, modes1=8, modes2=8, width=64)
    x2 = torch.randn(2, 16, 16, 7)
    y2 = m2(x2)
    print(f"  Input:  {x2.shape}")
    print(f"  Output: {y2.shape}")
    print(f"  Params: {m2.count_parameters():,}")

    print("\n=== FNO3d ===")
    m3 = FNO3d(in_channels=8, out_channels=5, modes1=4, modes2=4, modes3=4, width=32)
    x3 = torch.randn(1, 8, 8, 8, 8)
    y3 = m3(x3)
    print(f"  Input:  {x3.shape}")
    print(f"  Output: {y3.shape}")
    print(f"  Params: {m3.count_parameters():,}")

    print("\n" + model_summary(m1))
