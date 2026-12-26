-- Esquema de la demo Naltech en SQL Server.
-- La app lo crea automaticamente al arrancar; este archivo sirve para
-- crearlo a mano o revisarlo.

IF DB_ID('NaltechDemo') IS NULL CREATE DATABASE NaltechDemo;
GO
USE NaltechDemo;
GO

IF OBJECT_ID('dbo.Telemetria','U') IS NULL
CREATE TABLE dbo.Telemetria(
    id BIGINT IDENTITY PRIMARY KEY,
    ts DATETIME2 NOT NULL,
    rpm FLOAT, temp_c FLOAT, amperaje FLOAT, vibracion FLOAT,
    presion FLOAT, flujo_tnh FLOAT, estado NVARCHAR(20)
);
GO

IF OBJECT_ID('dbo.Produccion','U') IS NULL
CREATE TABLE dbo.Produccion(
    id BIGINT IDENTITY PRIMARY KEY,
    ts DATETIME2 NOT NULL,
    tn_producidas FLOAT, tn_teoricas FLOAT, tn_plan FLOAT, tn_conformes FLOAT,
    min_planificados FLOAT, min_parada FLOAT
);
GO

IF OBJECT_ID('dbo.Paradas','U') IS NULL
CREATE TABLE dbo.Paradas(
    id BIGINT IDENTITY PRIMARY KEY,
    ts_inicio DATETIME2 NOT NULL,
    ts_fin DATETIME2 NULL,
    motivo NVARCHAR(80), componente NVARCHAR(80), minutos FLOAT NULL
);
GO
