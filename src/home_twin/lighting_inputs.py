"""Closed lighting specifications shared by the browser and MCP adapters."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field


class WallLightSpecInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    model: str | None = None
    lumens: Annotated[float | None, Field(gt=0)] = 350
    cct_kelvin: Annotated[int | None, Field(gt=0)] = 3000
    cri: Annotated[float | None, Field(ge=0, le=100)] = 90
    dimmable: bool = True
    projection_mm: Annotated[float, Field(gt=0)] = 150
    head_diameter_mm: Annotated[float, Field(gt=0)] = 70
    backplate_diameter_mm: Annotated[float, Field(gt=0)] = 110
